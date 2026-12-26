#!/bin/busybox ash
# Fast offline path for the exact bundled CLI list. The native tce-setup
# still discovers/mounts the CD, performs ldconfig and runs start scripts.
# This script only replaces repeated process/sudo/dependency setup work.
plan=/opt/lab-fast-boot
list=$1
cmdline=" $(cat /proc/cmdline) "
case "$cmdline" in *" lab_native_extensions "*) exit 1;; esac
case "$cmdline" in *" text "*) ;; *) exit 1;; esac
case "$list" in /mnt/*/cde/cli.lst) ;; *) exit 1;; esac
[ "$(id -u)" = 0 ] || exit 1
[ -f "$list" ] && cmp -s "$list" "$plan/cli.lst" || exit 1
cde=${list%/*}
[ ! -e "$cde/copy2fs.flg" ] && cmp -s "$cde/copy2fs.lst" "$plan/copy2fs.lst" || exit 1
optional=$cde/optional
# Validate all dependencies before changing anything. Unknown package
# layouts use the normal loader; no change to the protected ISO.
cd "$optional" || exit 1
md5sum -cs "$plan/deps.md5" || exit 1
deps=""
while read -r sum name; do deps="$deps $name "; done < "$plan/deps.md5"
copy=""
while read -r name; do copy="$copy $name "; done < "$plan/copy2fs.lst"
dirs=""
while read -r pkg; do
    [ -f "$pkg" ] || exit 1
    case "$deps" in *" $pkg.dep "*) ;; *) [ ! -e "$pkg.dep" ] || exit 1;; esac
    dirs="$dirs /tmp/tcloop/${pkg%.tcz}"
done < "$plan/order.lst"
# Package names in the plan are generated from the pinned CLI image.
# No user-supplied path or instruction is evaluated.
mkdir -p $dirs /mnt/test || exit 1
installed=/usr/local/tce.installed
kernel=$(uname -r)
while read -r pkg; do
    app=${pkg%.tcz}
    [ -f "$installed/$app" ] && continue
    case "$copy" in
        *" $pkg "*|*" $app "*)
            mount "$pkg" /mnt/test -t squashfs -o loop,ro || exit 1
            if [ "$(ls -A /mnt/test)" ]; then
                yes n | /bin/cp -ai /mnt/test/. / 2>/dev/null
                [ ! -d "/mnt/test/usr/local/lib/modules/$kernel" ] || : > /etc/sysconfig/newmodules
            fi
            umount -d /mnt/test || exit 1
            ;;
        *)
            target=/tmp/tcloop/$app
            mount "$pkg" "$target" -t squashfs -o loop,ro || exit 1
            # All locked-list packages contain real files, not empty markers.
            yes n | /bin/cp -ais "$target"/* / 2>/dev/null
            [ ! -d "$target/usr/local/lib/modules/$kernel" ] || : > /etc/sysconfig/newmodules
            ;;
    esac
    if [ -x "$installed/$app" ]; then
        printf '%s\n' "$installed/$app" >> /tmp/setup.lst
    else
        : > "$installed/$app"
    fi
done < "$plan/order.lst"
# The standard lab-lazy startup script checks each destination. Precreate
# its exact symlink set in one no-overwrite copy, avoiding a fork per link.
if cmp -s /usr/local/share/lab-lazy/commands.tsv "$plan/commands.tsv"; then
    /bin/cp -an /opt/lab-lazy-links/* /usr/local/bin/ 2>/dev/null || :
fi
: > /tmp/lab-fast-extensions
exit 0
