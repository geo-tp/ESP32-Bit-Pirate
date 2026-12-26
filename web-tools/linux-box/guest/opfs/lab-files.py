#!/usr/local/bin/python3.9
"""Local file exchange for the browser VM's dedicated virtio port."""
import json
import errno
import os
import stat
import struct
import tty
import select
import zlib

MIB = 1024 * 1024
GIB = 1024 * MIB
ABSOLUTE_MAX_FILE = 256 * GIB
DISK_BACKED = os.path.isfile("/tmp/lab-disk-ready")
IMPORT_CHECK_INTERVAL = 8 * MIB

def memory_info():
    total = available = None
    try:
        with open("/proc/meminfo", "r") as mem:
            for line in mem:
                if line.startswith("MemTotal:"):
                    total = int(line.split()[1]) * 1024
                elif line.startswith("MemAvailable:"):
                    available = int(line.split()[1]) * 1024
                if total is not None and available is not None:
                    break
    except (OSError, ValueError, IndexError):
        pass
    return total, available

def file_limit(total):
    """Match the selectable VM RAM tiers, allowing for kernel-reserved RAM."""
    if total is None:
        return GIB  # conservative compatibility fallback
    if total >= 3072 * MIB:
        return 3 * GIB
    if total >= 1536 * MIB:
        return 2 * GIB
    if total >= 768 * MIB:
        return GIB
    return 512 * MIB

def memory_reserve(total):
    return max(128 * MIB, (total or 0) // 16)

def limit_label(limit):
    return "%g GiB" % (limit / GIB) if limit >= GIB else "%g MiB" % (limit / MIB)

VM_MEMORY, _ = memory_info()
MAX_FILE = ABSOLUTE_MAX_FILE if DISK_BACKED else file_limit(VM_MEMORY)
MEMORY_RESERVE = memory_reserve(VM_MEMORY)
MAX_CLIPBOARD = 64 * 1024
CHUNK = 64 * 1024
IMPORT_CHUNK = 1024 * 1024
# Physical host virtio receive descriptors are still filled in <=4000-byte slices.
SHARE = os.path.expanduser("~/share")
os.makedirs(SHARE, exist_ok=True)
directory = os.open(SHARE, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
if DISK_BACKED:
    disk_space = os.fstatvfs(directory)
    MAX_FILE = min(ABSOLUTE_MAX_FILE, disk_space.f_blocks * disk_space.f_frsize)
port = os.open("/dev/hvc1", os.O_RDWR | os.O_NOCTTY)
tty.setraw(port)
incoming = outgoing = clipboard_in = zip_job = None
incoming_source = None
COPY_CHUNK = 4 * MIB
COPY_FLUSH_INTERVAL = 32 * MIB
MAGIC = b"\xffLABF58\x00"
TOKEN = os.urandom(16)
HEADER = struct.Struct("<8s16sIIBI")
request_id = 0
read_ahead = bytearray()

def exact(n, partial=False):
    data = bytearray(n)
    view = memoryview(data)
    if read_ahead:
        count = min(n, len(read_ahead))
        view[:count] = read_ahead[:count]
        del read_ahead[:count]
        view = view[count:]
        partial = partial or count > 0
    while view:
        # A partially delivered frame must not wedge the service forever.
        # Idle connections still wait indefinitely for the first byte.
        if partial and not select.select([port], [], [], 180)[0]:
            raise EOFError("incomplete file connection frame")
        count = os.readv(port, [view])
        if count <= 0:
            raise EOFError("file connection closed")
        view = view[count:]
        partial = True
    return data

def read_header():
    # Ignore stale bytes from a terminated daemon/generation. The token is
    # freshly random per daemon process, and the host sends it on every frame.
    prefix = MAGIC + TOKEN
    candidate = exact(len(prefix))
    while candidate != prefix:
        match = candidate.find(prefix)
        if match >= 0:
            read_ahead[:0] = candidate[match + len(prefix):]
            break
        if not select.select([port], [], [], 180)[0]:
            raise EOFError("waiting for new file connection frame")
        block = os.read(port, 4096)
        if not block:
            raise EOFError("file connection closed")
        candidate = candidate[-len(prefix)+1:] + block
    rest = exact(HEADER.size-len(prefix), True)
    return HEADER.unpack(prefix + rest)

def write_all(data):
    while data:
        n = os.write(port, data)
        if n <= 0:
            raise EOFError("file connection closed")
        data = data[n:]

def packet(kind, data=b""):
    write_all(HEADER.pack(MAGIC, TOKEN, request_id, len(data), kind, zlib.crc32(data)) + data)

def reply(**fields):
    packet(0x80, json.dumps({"ok": True, **fields}, ensure_ascii=False).encode())

def error(exc):
    packet(0x80, json.dumps({"ok": False, "error": str(exc)}).encode())

def valid_name(value, allow_hidden=False):
    if (not isinstance(value, str) or not value or value in (".", "..") or value.startswith(".lab-") or
            (value.startswith(".") and not allow_hidden) or
            len(value.encode()) > 180 or any(c in value for c in "/\\") or
            any(ord(c) < 32 or ord(c) == 127 for c in value)):
        raise ValueError("Invalid file name")
    return value

def open_folder(path="", allow_hidden=False):
    """Open a visible folder under the shared root without following links."""
    if not isinstance(path, str) or len(path.encode()) > 2048:
        raise ValueError("Invalid shared folder path")
    parts = path.split("/") if path else []
    if len(parts) > 32:
        raise ValueError("Shared folder path is too deep")
    for part in parts:
        valid_name(part, allow_hidden)
    fd = os.dup(directory)
    try:
        for part in parts:
            child = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                            dir_fd=fd)
            os.close(fd)
            fd = child
        return fd
    except BaseException:
        os.close(fd)
        raise

def file_identity(info):
    return f"{info.st_dev}:{info.st_ino}"

def mount_id(fd):
    with open(f"/proc/self/fdinfo/{fd}", "r") as info:
        for line in info:
            if line.startswith("mnt_id:"):
                return int(line.split()[1])
    raise ValueError("Cannot verify shared folder mount")

def remove_tree(fd, device, depth=0, root_mount=None):
    if root_mount is None:
        root_mount = mount_id(fd)
    elif mount_id(fd) != root_mount:
        raise ValueError("Cannot delete a mounted filesystem")
    if depth > 128:
        raise ValueError("Folder is too deeply nested")
    for child in os.listdir(fd):
        info = os.stat(child, dir_fd=fd, follow_symlinks=False)
        if info.st_dev != device:
            raise ValueError("Cannot delete a mounted filesystem")
        if stat.S_ISDIR(info.st_mode):
            nested = os.open(child, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                             dir_fd=fd)
            try:
                if file_identity(os.fstat(nested)) != file_identity(info):
                    raise ValueError("Folder contents changed during deletion")
                remove_tree(nested, device, depth + 1, root_mount)
                if file_identity(os.stat(child, dir_fd=fd, follow_symlinks=False)) != file_identity(info):
                    raise ValueError("Folder contents changed during deletion")
                os.rmdir(child, dir_fd=fd)
            finally:
                os.close(nested)
        else:
            # A symlink or special entry inside the selected directory is
            # removed as an entry only; its target is never opened.
            os.unlink(child, dir_fd=fd)

def clear_shared_files():
    """Clear the existing share root, including hidden files, not its mount."""
    try:
        remove_tree(directory, os.fstat(directory).st_dev)
        if os.listdir(directory):
            raise ValueError("New files appeared during deletion; stop running tasks and retry")
    except (OSError, ValueError) as exc:
        raise ValueError(f"Clear stopped: {exc}. Some contents may already be deleted.") from exc
    if DISK_BACKED:
        os.sync()

def remove_shared_entry(request):
    """Delete only the selected entry under ~/share, never follow symlinks."""
    name = valid_name(request["name"])
    kind = request["type"]
    if kind not in ("file", "directory"):
        raise ValueError("Invalid deletion type")
    parent = open_folder(request.get("path", ""))
    device = os.fstat(directory).st_dev

    try:
        if os.fstat(parent).st_dev != device or mount_id(parent) != mount_id(directory):
            raise ValueError("Cannot delete from a mounted filesystem")
        info = os.stat(name, dir_fd=parent, follow_symlinks=False)
        if info.st_dev != device or request.get("identity") != file_identity(info):
            raise ValueError("File changed; refresh Files and try again")
        if kind == "file" and stat.S_ISREG(info.st_mode):
            os.unlink(name, dir_fd=parent)
        elif kind == "directory" and stat.S_ISDIR(info.st_mode):
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW,
                         dir_fd=parent)
            try:
                if file_identity(os.fstat(fd)) != file_identity(info):
                    raise ValueError("Folder changed; refresh Files and try again")
                try:
                    remove_tree(fd, device, root_mount=mount_id(directory))
                    if file_identity(os.stat(name, dir_fd=parent, follow_symlinks=False)) != file_identity(info):
                        raise ValueError("Folder changed during deletion")
                    os.rmdir(name, dir_fd=parent)
                except (OSError, ValueError) as exc:
                    raise ValueError(f"Folder deletion stopped: {exc}. Some contents may already be deleted.") from exc
            finally:
                os.close(fd)
        else:
            raise ValueError("File type changed; refresh Files and try again")
    finally:
        os.close(parent)

def import_capacity(parent):
    space = os.fstatvfs(parent)
    capacity = space.f_bavail * space.f_frsize
    # ~/share is in the volatile VM filesystem. Leave room for Linux and tools.
    if not DISK_BACKED:
        _, available = memory_info()
        if available is not None:
            capacity = min(capacity, max(0, available - MEMORY_RESERVE))
    return min(MAX_FILE, capacity)

# Incremental ZIP creation in an unlinked temporary file outside ~/share.
ZIP_STEP_BYTES = 256 * 1024
ZIP_STEP_ITEMS = 32
ZIP_MAX_ENTRIES = 8192
ZIP_MAX_NAMES = 4 * 1024 * 1024

def archive_component(name):
    if (not name or name in (".", "..") or len(name.encode()) > 255 or
            any(c in name for c in "/\\:") or
            any(ord(c) < 32 or ord(c) == 127 for c in name)):
        raise ValueError("Folder contains a filename unsafe for ZIP export")
    return name

class BoundedArchive:
    """Seekable output; prevent archive growth beyond the storage/file budget."""
    def __init__(self, file, max_size=MAX_FILE):
        self.file = file
        self.max_size = min(MAX_FILE, max_size)
        self.size = 0
        self.limit = 0

    def refresh_limit(self):
        self.limit = min(self.max_size, self.size + import_capacity(self.file.fileno()))

    def write(self, data):
        end = self.file.tell() + len(data)
        if end > self.max_size:
            raise ValueError("ZIP exceeds the %s export limit" % limit_label(self.max_size))
        if end > self.limit:
            raise OSError("Not enough storage for the ZIP. Free space and retry.")
        written = self.file.write(data)
        self.size = max(self.size, self.file.tell())
        return written

    def tell(self):
        return self.file.tell()

    def seek(self, offset, whence=0):
        return self.file.seek(offset, whence)

    def flush(self):
        return self.file.flush()

class FolderArchive:
    def __init__(self, path, name, max_size=MAX_FILE):
        import tempfile
        import zipfile
        self.zipfile = zipfile
        self.root = self.temp = self.archive = self.walker = None
        self.entries = self.names = self.processed = self.total = self.skipped = 0
        try:
            archive_component(name)
            parent = path + "/" + name if path else name
            self.root = open_folder(parent)
            self.device = os.fstat(self.root).st_dev
            self.temp = tempfile.TemporaryFile(mode="w+b", dir="/mnt/labdisk/tmp" if DISK_BACKED else "/tmp")
            self.output = BoundedArchive(self.temp, max_size)
            self.output.refresh_limit()
            self.archive = zipfile.ZipFile(self.output, "w", compression=zipfile.ZIP_DEFLATED,
                                           compresslevel=1, allowZip64=True)
            self.walker = self.walk(self.root, name, 0)
        except BaseException:
            self.close()
            raise

    def info(self, path, directory_entry=False):
        self.entries += 1
        name_size = len(path.encode())
        self.names += name_size
        if (self.entries > ZIP_MAX_ENTRIES or self.names > ZIP_MAX_NAMES or
                name_size > 2048):
            raise ValueError("Folder ZIP contains too many entries or very long paths")
        # Safe entry permissions; never store symlinks or special permissions.
        # Explicit directory entries preserve empty directories.
        info = self.zipfile.ZipInfo(path + "/" if directory_entry else path)
        info.create_system = 3
        info.external_attr = ((stat.S_IFDIR | 0o755) << 16 | 0x10 if directory_entry
                              else (stat.S_IFREG | 0o644) << 16)
        info.compress_type = self.zipfile.ZIP_STORED if directory_entry else self.zipfile.ZIP_DEFLATED
        if not directory_entry:
            info._compresslevel = 1
        return info

    def walk(self, fd, prefix, depth):
        if depth > 32:
            raise ValueError("Folder ZIP is too deep")
        self.archive.writestr(self.info(prefix, True), b"")
        yield 0
        # Descriptor-relative operations prevent symlink traversal.
        with os.scandir(fd) as children:
            for entry in children:
                name = entry.name
                source_info = entry.stat(follow_symlinks=False)
                if (name.startswith(".lab-") or source_info.st_dev != self.device or
                        not (stat.S_ISDIR(source_info.st_mode) or stat.S_ISREG(source_info.st_mode))):
                    self.skipped += 1
                    yield 0
                    continue
                archive_component(name)
                path = prefix + "/" + name
                flags = os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK
                if stat.S_ISDIR(source_info.st_mode):
                    child = os.open(name, flags | os.O_DIRECTORY, dir_fd=fd)
                    try:
                        if os.fstat(child).st_dev != self.device:
                            raise ValueError("Folder changed during ZIP export")
                        yield from self.walk(child, path, depth + 1)
                    finally:
                        os.close(child)
                else:
                    child = os.open(name, flags, dir_fd=fd)
                    try:
                        info = os.fstat(child)
                        if not stat.S_ISREG(info.st_mode) or info.st_dev != self.device:
                            raise ValueError("Folder changed during ZIP export")
                        self.total += info.st_size
                        if self.total > MAX_FILE:
                            raise ValueError("Folder contains more than %s of files" % limit_label(MAX_FILE))
                        remaining = info.st_size
                        entry = self.info(path)
                        # Python must know the size before opening the member
                        # so it can emit ZIP64 headers for >2 GiB entries.
                        entry.file_size = info.st_size
                        with self.archive.open(entry, "w") as destination:
                            while remaining:
                                block = os.read(child, min(ZIP_STEP_BYTES, remaining))
                                if not block:
                                    raise ValueError("File changed during ZIP export")
                                destination.write(block)
                                self.processed += len(block)
                                remaining -= len(block)
                                yield len(block)
                            if os.fstat(child).st_size != info.st_size:
                                raise ValueError("File changed during ZIP export")
                        yield 0
                    finally:
                        os.close(child)

    def step(self):
        self.output.refresh_limit()
        processed = 0
        for _ in range(ZIP_STEP_ITEMS):
            try:
                processed += next(self.walker)
            except StopIteration:
                self.archive.close()
                self.archive = None
                self.temp.seek(0)
                fd = os.dup(self.temp.fileno())
                return (fd, self.output.size, 0)
            if processed >= ZIP_STEP_BYTES:
                break
        return None

    def close(self):
        try:
            if self.walker:
                try:
                    self.walker.close()
                except Exception:
                    pass
        finally:
            if self.archive:
                try:
                    self.archive.close()
                except Exception:
                    pass
            self.archive = self.walker = None
            if self.temp:
                self.temp.close()
                self.temp = None
            if self.root is not None:
                os.close(self.root)
                self.root = None

def finish_import():
    global incoming, incoming_source
    if incoming_source is not None:
        source = incoming_source
        incoming_source = None
        try:
            os.close(source)
        except OSError:
            pass
    if incoming:
        fd, parent, tmp, _, _, _ = incoming
        incoming = None
        try:
            os.close(fd)
            try:
                os.unlink(tmp, dir_fd=parent)
            except FileNotFoundError:
                pass
        finally:
            os.close(parent)

def abort():
    global outgoing, clipboard_in, zip_job
    clipboard_in = None
    try:
        finish_import()
    finally:
        if zip_job:
            job = zip_job
            zip_job = None
            job.close()
        if outgoing:
            fd = outgoing[0]
            outgoing = None
            os.close(fd)

def xclip(selection, data=None):
    """Use guest X selections only on an explicit browser clipboard request."""
    import subprocess  # defer expensive process/selector imports until X clipboard use
    if selection not in ("clipboard", "primary"):
        raise ValueError("Invalid X selection")
    env = dict(os.environ, DISPLAY=":0.0",
               XAUTHORITY=os.path.expanduser("~/.Xauthority"))
    args = ["/usr/local/bin/xclip", "-selection", selection]
    try:
        if data is None:
            result = subprocess.run(args + ["-o"], env=env, stdout=subprocess.PIPE,
                                    stderr=subprocess.DEVNULL, timeout=5, check=True)
            if len(result.stdout) > MAX_CLIPBOARD:
                raise ValueError("Clipboard text exceeds 64 KiB")
            return result.stdout
        subprocess.run(args + ["-i", "-silent"], env=env, input=data,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       timeout=5, check=True)
    except (subprocess.SubprocessError, OSError) as exc:
        raise ValueError("Guest X clipboard is unavailable") from exc

def desktop_ready():
    """Report the real X server and native Tiny Core WM, not BIOS pixels."""
    if not os.path.exists("/tmp/.X11-unix/X0"):
        return False
    if os.path.exists("/tmp/lab-desktop-ready"):
        return True
    # Fallback for environments where the optional internal UART cannot
    # deliver the startup notification. Inspect only the native WM process.
    for pid in os.listdir("/proc"):
        if not pid.isdecimal():
            continue
        try:
            with open("/proc/" + pid + "/comm", "r") as proc:
                if proc.read().strip() in ("flwm", "flwm_topside"):
                    return True
        except OSError:
            continue
    return False

def open_9p_source(token, size):
    if (not isinstance(token, str) or not token.startswith(".lab-import-") or len(token) != 44
            or any(c not in "0123456789abcdef" for c in token[12:])):
        raise ValueError("Invalid 9P staging name")
    with open("/proc/mounts", "r") as mounts:
        if not any(line.startswith("host9p /mnt/lab9p 9p ro,") for line in mounts):
            raise OSError("9P mount unavailable")
    parent = os.open("/mnt/lab9p", os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    source = None
    try:
        source = os.open(token, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        info = os.fstat(source)
        if (not stat.S_ISREG(info.st_mode) or info.st_size != size
                or info.st_dev != os.fstat(parent).st_dev):
            raise OSError("Unexpected 9P import source")
        return source
    except BaseException:
        if source is not None:
            os.close(source)
        raise
    finally:
        os.close(parent)

def handle(kind, data):
    global incoming, outgoing, clipboard_in, zip_job, incoming_source
    if kind == 1:                       # connection / reset
        abort()
        reply(limit=MAX_FILE, chunk=CHUNK, storage="disk" if DISK_BACKED else "ram")
    elif kind == 2:                     # import start
        abort()
        request = json.loads(data)
        folder_import = request.get("folderImport") is True
        name = valid_name(request["name"], folder_import)
        size = request["size"]
        if type(size) is not int or not 0 <= size <= MAX_FILE:
            raise ValueError("File exceeds the %s storage limit" % limit_label(MAX_FILE))
        parent = open_folder(request.get("path", ""), folder_import)
        try:
            if folder_import and os.fstat(parent).st_dev != os.fstat(directory).st_dev:
                raise ValueError("Cannot import into a mounted filesystem")
            try:
                os.stat(name, dir_fd=parent, follow_symlinks=False)
            except FileNotFoundError:
                pass
            else:
                raise FileExistsError("File already exists in this folder")
            capacity = import_capacity(parent)
            if size > capacity:
                raise OSError("Not enough storage (%.0f MiB available for import). Free space and retry." % (capacity / 1024 / 1024))
            # Exclusive temporary file in the exact directory being imported to.
            for _ in range(10):
                tmp = ".lab-" + os.urandom(12).hex()
                try:
                    fd = os.open(tmp, os.O_CREAT | os.O_EXCL | os.O_RDWR | os.O_NOFOLLOW,
                                 0o600, dir_fd=parent)
                    break
                except FileExistsError:
                    continue
            else:
                raise OSError("Could not create an import file")
            incoming = (fd, parent, tmp, name, size, 0)
        except BaseException:
            os.close(parent)
            raise
        reply()
    elif kind == 3:                     # import data
        if not incoming or incoming_source is not None:
            raise ValueError("No streaming import in progress")
        fd, parent, tmp, name, size, offset = incoming
        if len(data) > IMPORT_CHUNK or offset + len(data) > size:
            raise ValueError("Unexpected import data length")
        # A concurrent guest process may consume RAM after import start.
        # Recheck at bounded intervals; the temporary file remains atomic.
        if (offset // IMPORT_CHECK_INTERVAL != (offset + len(data)) // IMPORT_CHECK_INTERVAL
                and size - offset > import_capacity(parent)):
            raise OSError("VM space decreased during import. Free space and retry.")
        view = memoryview(data)
        while view:
            n = os.write(fd, view)
            if n <= 0:
                raise OSError("Could not write imported file")
            view = view[n:]
        incoming = (fd, parent, tmp, name, size, offset + len(data))
        reply()
    elif kind == 24:                    # verify actual browser-to-guest data before fast import
        request = json.loads(data)
        source = None
        try:
            source = open_9p_source(request.get("source"), 4096)
            data = bytearray()
            while len(data) < 4096:
                chunk = os.read(source, 4096-len(data))
                if not chunk:
                    raise OSError("Incomplete 9P probe")
                data.extend(chunk)
            reply(available=True, crc=zlib.crc32(data))
        except OSError:
            reply(available=False)
        finally:
            if source is not None:
                os.close(source)
    elif kind == 22:                    # attach a private browser 9P import source
        if not incoming or incoming_source is not None or incoming[5] != 0:
            raise ValueError("No new import in progress")
        request = json.loads(data)
        try:
            incoming_source = open_9p_source(request.get("source"), incoming[4])
        except OSError:
            # Original temp file is still empty: safe to use the old transport.
            reply(available=False)
        else:
            reply(available=True, chunk=COPY_CHUNK)
    elif kind == 23:                    # copy one bounded batch from 9P to the temp file
        if not incoming or incoming_source is None or data:
            raise ValueError("No 9P import in progress")
        fd, parent, tmp, name, size, offset = incoming
        end = min(size, offset + COPY_CHUNK)
        if offset < end and offset // IMPORT_CHECK_INTERVAL != end // IMPORT_CHECK_INTERVAL and size - offset > import_capacity(parent):
            raise OSError("VM space decreased during import. Free space and retry.")
        start = offset
        try:
            # One reusable guest buffer. Avoid pinning source cache pages
            # through sendfile/splice while ext4 queues dirty destination pages.
            buffer = bytearray(min(IMPORT_CHUNK, max(1, end - offset)))
            view = memoryview(buffer)
            while offset < end:
                count = min(len(buffer), end - offset)
                n = os.preadv(incoming_source, [view[:count]], offset)
                if n <= 0 or n > count:
                    raise OSError("Unexpected end of 9P file")
                rest = view[:n]
                while rest:
                    written = os.write(fd, rest)
                    if written <= 0:
                        raise OSError("Could not write imported file")
                    rest = rest[written:]
                offset += n
                incoming = (fd, parent, tmp, name, size, offset)
            # The source is read-only and will never be reread in this transfer.
            # Drop its consumed cache pages, while keeping future readahead.
            if hasattr(os, "posix_fadvise"):
                try:
                    os.posix_fadvise(incoming_source, start, offset-start, os.POSIX_FADV_DONTNEED)
                except OSError:
                    pass
            # Bound guest dirty page-cache usage on huge imports. The final
            # atomic commit still fsyncs and links exactly as before.
            if start // COPY_FLUSH_INTERVAL != offset // COPY_FLUSH_INTERVAL:
                os.fsync(fd)
                if hasattr(os, "posix_fadvise"):
                    try:
                        base = (start // COPY_FLUSH_INTERVAL) * COPY_FLUSH_INTERVAL
                        os.posix_fadvise(fd, base, offset-base, os.POSIX_FADV_DONTNEED)
                    except OSError:
                        pass
        except OSError as exc:
            if exc.errno in (errno.ENOSPC, errno.EDQUOT, errno.EFBIG, errno.EROFS, errno.EACCES, errno.EPERM):
                raise
            # The destination has never been committed. Only after the
            # temporary file and source are closed can the host retry.
            abort()
            reply(available=False)
            return
        reply(offset=offset)
    elif kind == 4:                     # finalize atomically; never overwrite
        if not incoming:
            raise ValueError("No import in progress")
        fd, parent, tmp, name, size, offset = incoming
        if size != offset:
            raise ValueError("Incomplete import")
        os.fsync(fd)
        os.link(tmp, name, src_dir_fd=parent, dst_dir_fd=parent,
                follow_symlinks=False)
        if DISK_BACKED:
            os.fsync(parent)
        finish_import()
        reply()
    elif kind == 5:                     # open a regular file for export
        abort()
        request = json.loads(data)
        name = valid_name(request["name"])
        parent = open_folder(request.get("path", ""))
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                         dir_fd=parent)
        finally:
            os.close(parent)
        try:
            info = os.fstat(fd)
            if not stat.S_ISREG(info.st_mode) or info.st_size > MAX_FILE:
                raise ValueError("Only regular files up to %s can be exported" % limit_label(MAX_FILE))
            outgoing = (fd, info.st_size, 0)
            reply(size=info.st_size, chunk=CHUNK)
        except Exception:
            os.close(fd)
            outgoing = None
            raise
    elif kind == 6:                     # request one export chunk
        if not outgoing:
            raise ValueError("No export open")
        fd, size, offset = outgoing
        block = os.read(fd, min(CHUNK, size - offset))
        if not block and offset != size:
            raise ValueError("File changed during export")
        offset += len(block)
        if offset == size:
            os.close(fd)
            outgoing = None
        else:
            outgoing = (fd, size, offset)
        packet(0x81, block)
    elif kind == 7:
        abort()
        reply()
    elif kind == 8:                     # list visible folders and regular files
        request = json.loads(data) if data else {}
        parent = open_folder(request.get("path", ""))
        try:
            files = []
            for name in os.listdir(parent):
                try:
                    if (incoming is None and len(name)==29 and name.startswith(".lab-")
                            and all(c in "0123456789abcdef" for c in name[5:])):
                        stale = os.stat(name, dir_fd=parent, follow_symlinks=False)
                        if stat.S_ISREG(stale.st_mode) and stale.st_dev==os.fstat(directory).st_dev:
                            os.unlink(name, dir_fd=parent)
                        continue
                    valid_name(name)
                    info = os.stat(name, dir_fd=parent, follow_symlinks=False)
                    if stat.S_ISDIR(info.st_mode):
                        files.append({"name": name, "size": 0, "type": "directory", "identity": file_identity(info)})
                    elif stat.S_ISREG(info.st_mode):
                        files.append({"name": name, "size": info.st_size, "type": "file", "identity": file_identity(info)})
                except (OSError, ValueError):
                    continue
            capacity = import_capacity(parent)
            files.sort(key=lambda f: (f["type"] != "directory", f["name"].casefold(), f["name"]))
        finally:
            os.close(parent)
        reply(files=files[:512], truncated=len(files) > 512, available=capacity, limit=MAX_FILE, storage="disk" if DISK_BACKED else "ram")
    elif kind == 9:                     # copy from X clipboard / primary
        request = json.loads(data)
        selection = request.get("selection", "clipboard")
        try:
            content = xclip(selection)
        except ValueError:
            if not request.get("fallback"):
                raise
            content = xclip("primary" if selection == "clipboard" else "clipboard")
        packet(0x81, content)
    elif kind == 10:                    # begin host-to-X clipboard transfer
        abort()
        size = json.loads(data)["size"]
        if type(size) is not int or not 0 <= size <= MAX_CLIPBOARD:
            raise ValueError("Clipboard text exceeds 64 KiB")
        clipboard_in = (size, bytearray())
        reply()
    elif kind == 11:
        if clipboard_in is None:
            raise ValueError("No clipboard transfer in progress")
        size, content = clipboard_in
        if len(content) + len(data) > size:
            raise ValueError("Unexpected clipboard data length")
        content.extend(data)
        reply()
    elif kind == 12:
        if clipboard_in is None:
            raise ValueError("No clipboard transfer in progress")
        size, content = clipboard_in
        if len(content) != size:
            raise ValueError("Incomplete clipboard transfer")
        # Populate both selections: GUI applications use CLIPBOARD, traditional
        # X terminals use PRIMARY / middle-click / Shift+Insert.
        xclip("clipboard", bytes(content))
        xclip("primary", bytes(content))
        clipboard_in = None
        reply()
    elif kind == 13:                    # independent graphical readiness probe
        reply(desktop=desktop_ready())
    elif kind == 14:                    # begin ZIP of a selected folder
        abort()
        request = json.loads(data)
        name = valid_name(request["name"])
        path = request.get("path", "")
        if not isinstance(path, str):
            raise ValueError("Invalid shared folder path")
        max_size = request.get("maxSize", MAX_FILE)
        if type(max_size) is not int or not 1 <= max_size <= ABSOLUTE_MAX_FILE:
            raise ValueError("Invalid ZIP export limit")
        zip_job = FolderArchive(path, name, min(MAX_FILE, max_size))
        reply(preparing=True, processed=0, entries=0, skipped=0)
    elif kind == 15:                    # incrementally prepare ZIP, then export
        if not zip_job:
            raise ValueError("No folder ZIP in progress")
        result = zip_job.step()
        fields = dict(processed=zip_job.processed, entries=zip_job.entries,
                      skipped=zip_job.skipped)
        if result is None:
            reply(preparing=True, **fields)
        else:
            outgoing = result
            zip_job.close()
            zip_job = None
            reply(preparing=False, size=outgoing[1], chunk=CHUNK, **fields)
    elif kind == 16:                    # delete selected file / directory
        abort()
        remove_shared_entry(json.loads(data))
        reply()
    elif kind == 17:                    # resize the local serial terminal
        # The serial tty has no display geometry of its own. Set its
        # actual window size so ncurses/readline use the browser's rows
        # and columns, and the kernel delivers SIGWINCH to foreground apps.
        import fcntl
        import termios
        request = json.loads(data)
        rows, cols = request["rows"], request["cols"]
        if type(rows) is not int or type(cols) is not int or not (1 <= rows <= 4096 and 2 <= cols <= 4096):
            raise ValueError("Invalid terminal size")
        console = os.open("/dev/ttyS0", os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
        try:
            fcntl.ioctl(console, termios.TIOCSWINSZ, struct.pack("HHHH", rows, cols, 0, 0))
        finally:
            os.close(console)
        reply()
    elif kind == 18:                    # restart ttyS0 only (no payload)
        if data:
            raise ValueError("Terminal restart takes no arguments")
        if any(x is not None for x in (incoming, outgoing, clipboard_in, zip_job)):
            raise ValueError("Finish the current file transfer first")
        # Fixed, root-owned helper; no command or PID comes from the browser.
        code = os.system("sudo -n /usr/local/bin/python3.9 -I -S -B -X pycache_prefix=/opt/lab-files-cache /usr/local/libexec/lab-restart-console.py")
        if code != 0:
            raise RuntimeError("Terminal restart failed. Try a full Linux restart.")
        reply()
    elif kind == 19:                    # exclusive directory for folder import
        if any(x is not None for x in (incoming, outgoing, clipboard_in, zip_job)):
            raise ValueError("Finish the current file transfer first")
        request = json.loads(data)
        name = valid_name(request["name"], True)
        parent = open_folder(request.get("path", ""), True)
        try:
            if os.fstat(parent).st_dev != os.fstat(directory).st_dev:
                raise ValueError("Cannot create folders on a mounted filesystem")
            if import_capacity(parent) < 4096:
                raise OSError("Not enough VM space to create a folder")
            # mkdir is exclusive: never merge with or overwrite an existing folder.
            try:
                os.mkdir(name, 0o700, dir_fd=parent)
            except FileExistsError:
                raise FileExistsError("A file or folder with that name already exists")
        finally:
            os.close(parent)
        reply()
    elif kind == 20:                    # flush the guest disk before retention/reboot
        if not DISK_BACKED:
            raise ValueError("No browser disk to synchronize")
        if any(x is not None for x in (incoming, outgoing, clipboard_in, zip_job)):
            raise ValueError("Finish the current file transfer first")
        os.sync()
        reply()
    elif kind == 21:                    # clear the entire shared folder in place
        if data or any(x is not None for x in (incoming, outgoing, clipboard_in, zip_job)):
            raise ValueError("Finish the current file transfer first")
        clear_shared_files()
        reply()
    else:
        raise ValueError("Unknown request")

try:
    # The browser can miss the first READY if port startup and listener
    # registration overlap. Announce the same generation until the first
    # request arrives; never insert unsolicited packets after a request.
    ready_payload = json.dumps(dict(protocol=2, fastImport=True, fastProbe=True, terminalResize=True, terminalRestart=True, folderImport=True, storageSync=DISK_BACKED, clearAll=True, importChunk=IMPORT_CHUNK, storage="disk" if DISK_BACKED else "ram", limit=MAX_FILE)).encode()
    while True:
        packet(0x82, ready_payload)
        if select.select([port], [], [], 10)[0]:
            break
    while True:
        _, _, request_id, size, kind, checksum = read_header()
        if size > (IMPORT_CHUNK if kind == 3 else CHUNK):
            # Logical frames are fragmented across receive descriptors by the host.
            raise ValueError("Oversized frame")
        data = exact(size, True)
        if zlib.crc32(data) != checksum:
            raise ValueError("File connection checksum mismatch")
        try:
            handle(kind, data)
        except (ValueError, KeyError, TypeError, AttributeError, OSError, ImportError, RuntimeError) as exc:
            abort()
            error(exc)
finally:
    abort()
    os.close(port)
    os.close(directory)
