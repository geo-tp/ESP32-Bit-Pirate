// The overlay bridges the short silence before the first Linux console output.
// File-service readiness remains independent of the visible boot log.
const bootTips = [
  ["Virtual machine", "Linux runs on one emulated CPU core, so heavy tasks are slower than native Linux."],
  ["Large files & RAM", "Some tools load entire files into RAM. Choose more VM RAM for large files."],
  ["USB adapter mode", "Select a Bit Pirate adapter mode, or connect other compatible serial hardware."],
  ["Flashrom", "Read or program compatible SPI flash (Bit Pirate SERPROG adapter)."],
  ["Sigrok CLI", "Capture and analyze digital signals (Bit Pirate SUMP adapter)."],
  ["Serial terminal", "Open microcom on /dev/ttyS1 (Bit Pirate CLI mode)."],
  ["LIRC", "Use native infrared tools with compatible hardware (Bit Pirate IR Toy adapter)."],
  ["Serial connection", "Connect USB exposes your serial device to Linux as /dev/ttyS1."],
  ["Local files", "Import into ~/share and export from the Files panel."],
  ["Command reference", "Copy or insert complete commands from the installed tool reference."],
  ["Binwalk 3", "Find and extract embedded files and compressed data in firmware binaries."],
  ["PhotoRec", "Recover lost files from raw disk dumps using file signatures."],
  ["AVRDUDE", "Read or program AVR chips (Bit Pirate AVRDUDE adapter)."],
  ["STM32Flash", "Use a compatible STM32 UART bootloader. Match USB baud and framing."],
  ["Hexedit", "Inspect and edit shared binary files in hexadecimal or ASCII, directly in the terminal."],
  ["OpenOCD & GDB", "Native debugging tools load only on first use."],
  ["JFFS2 & CramFS", "Inspect, extract or create embedded filesystem images."],
  ["UBI Reader & Mtools", "Extract UBI/UBIFS volumes or inspect and modify local FAT images."],
  ["Zstd & Lrzsz", "Compress local files or exchange files with compatible serial software."],
  ["Picocom & Modbus", "Connect an interactive serial terminal or read registers on compatible Modbus RTU devices."],
  ["Native utilities", "Edit text with Nano, compare files with GNU Diffutils, or compress files with LZ4."],
  ["Firmware files", "Convert HEX/SREC with SRecord, inspect ELF or explore SquashFS images."]
];
export function createBootProgress(doc = document, {onConsoleReady=()=>{},onStatus=()=>{}} = {}) {
 const $=id=>doc.getElementById(id);
 let phase=-1, started=0, timer=null, active=false, consoleReady=false, outputSeen=false;
 let serialWindow='';
 let graphical=false, desktopIsReady=false, filesAreReady=false;
 let tipTimer=null,tipIndex=0,downloading=false,extensionsSeen=false,usbConnected=false,guideTimer=null;
 function showTip() {
   const [title,description]=bootTips[tipIndex];
   $('boot-tip-title').textContent=title;
   $('boot-tip-text').textContent=description;
 }
 function nextTip() {
   if(!active||$('boot-overlay').hidden)return;
   tipIndex=(tipIndex+1)%bootTips.length;
   showTip();
 }
 function beginTips() {
   tipIndex=0;showTip();
   $('boot-tip').hidden=false;
   clearInterval(tipTimer);tipTimer=setInterval(nextTip,6000);
 }
 function stopTips() {
   clearInterval(tipTimer);tipTimer=null;
   $('boot-tip').hidden=true;
 }
 // The original boot log stays visible. The notices are nonmodal and
 // share fade, dismissal and session cleanup.
 function createNotice(id,closeId,duration=15000){
   const notice=$(id);
   let noticeTimer=null,hideTimer=null;
   function hide(immediate=false){
     clearTimeout(noticeTimer);noticeTimer=null;
     const finish=()=>{notice.hidden=true;notice.classList.remove('is-closing');hideTimer=null;};
     if(immediate||notice.hidden||globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
       clearTimeout(hideTimer);finish();return;
     }
     if(notice.classList.contains('is-closing'))return;
     notice.classList.add('is-closing');
     hideTimer=setTimeout(finish,200);
   }
   function show(){
     clearTimeout(hideTimer);hideTimer=null;
     notice.classList.remove('is-closing');notice.hidden=false;
     clearTimeout(noticeTimer);
     noticeTimer=setTimeout(()=>hide(),duration);
   }
   $(closeId).onclick=()=>hide();
   return {show,hide};
 }
 const extensionNotice=createNotice('boot-extensions-notice','boot-extensions-close');
 const shareNotice=createNotice('boot-share-notice','boot-share-close');
 const usbNotice=createNotice('usb-notice','usb-notice-close',5000);
 function usbState(state){
   if(state==='connected'){
     if(usbConnected)return;
     usbConnected=true;
   }else if(state==='closing'||state==='disconnected'){
     // A failed/cancelled chooser is not a disconnection. Closing is the
     // instant the serial bridge stops forwarding bytes; avoid replay on
     // final stream cleanup or repeated browser disconnect events.
     if(!usbConnected)return;
     usbConnected=false;
   }else return;
   $('usb-notice').dataset.state=usbConnected?'connected':'disconnected';
   $('usb-notice-title').textContent=usbConnected?'USB connected':'USB disconnected';
   $('usb-notice-text').textContent=usbConnected?'Device available in Linux at /dev/ttyS1.':'USB link to /dev/ttyS1 closed.';
   usbNotice.show();
 }
 function resetUsbNotice(){usbConnected=false;usbNotice.hide(true);}

 function showExtensionNotice(){
   extensionsSeen=true;
   onStatus('Loading Linux extensions…','busy');
   extensionNotice.show();
 }
 function advance(next,message) {
   if(!active||next<phase)return;
   phase=next;
   if(!outputSeen||graphical)$('boot-message').textContent=message;
 }
 function downloadProgress({loaded,total,done,source}){
   if(!active||$('boot-overlay').hidden)return;
   $('boot-download').hidden=false;downloading=!done;
   const MB=bytes=>(bytes/1000000).toFixed(1)+' MB';
   const meter=$('boot-download-meter');
   if(total>0){
     meter.max=total;meter.value=Math.min(loaded,total);
     $('boot-download-bytes').textContent=done?MB(loaded)+' · complete':MB(loaded)+' / '+MB(total);
   }else{
     meter.removeAttribute('value');
     $('boot-download-bytes').textContent=MB(loaded)+' loaded';
   }
   $('boot-download-label').textContent=source==='cache'?(done?'Cached image ready':'Reading cached image'):(done?'Linux image ready':'Loading Linux image');
 }
 function tick() {
   const elapsed=Math.floor((Date.now()-started)/1000);
   $('boot-elapsed').textContent=elapsed+'s elapsed';
   if(elapsed>=120)$('boot-message').textContent=downloading?'Still loading the Linux image…':graphical?'Graphical desktop is still starting…':'Still starting Linux…';
 }
 function hideOverlay() {
   $('boot-overlay').hidden=true;
   clearTimeout(guideTimer);guideTimer=null;$('boot-guide-open').disabled=true;
   clearInterval(timer);timer=null;stopTips();
 }
 function begin(profile,mode,{graphical:desktopMode=false}={}) {
   active=true;phase=-1;serialWindow='';consoleReady=false;outputSeen=false;graphical=desktopMode;desktopIsReady=false;filesAreReady=false;extensionsSeen=false;extensionNotice.hide(true);shareNotice.hide(true);resetUsbNotice();started=Date.now();
   clearInterval(timer);timer=setInterval(tick,1000);tick();
   $('boot-profile').textContent=profile+' · '+mode;
   $('boot-guide-time').textContent=graphical?'Graphical startup can take several minutes.':'Startup usually takes about a minute.';
   downloading=!graphical;$('boot-download').hidden=!downloading;
   $('boot-download-label').textContent='Loading Linux image';$('boot-download-bytes').textContent='Preparing…';
   $('boot-download-meter').removeAttribute('value');
   // Prevent a second click/tap on Start Linux from landing on the guide
   // button underneath after the launcher swaps to the boot overlay.
   const guideButton=$('boot-guide-open');
   clearTimeout(guideTimer);guideButton.disabled=true;
   $('boot-overlay').hidden=false;
   guideTimer=setTimeout(()=>{guideTimer=null;if(active&&!$('boot-overlay').hidden)guideButton.disabled=false;},500);
   onStatus('Starting Linux…','busy');
   $('runtime-badge').dataset.ready='false';
   beginTips();
   advance(0,'Initializing the emulator…');
 }
 function serialByte(byte) {
   if(!active)return;
   // Ignore control bytes and whitespace alone. Once printable boot text
   // arrives, reveal the original terminal immediately and never reopen.
   if(!outputSeen && byte>32 && byte!==127){
     outputSeen=true;
     if(graphical){$('boot-message').textContent='Starting Linux and the graphical desktop…';}
     else hideOverlay();
   }
   serialWindow=(serialWindow+String.fromCharCode(byte)).slice(-220);
   if(!graphical&&!extensionsSeen&&/Loading extensions/i.test(serialWindow.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'')))
     showExtensionNotice();
   // Only the actual interactive shell prompt, not the login message,
   // means it is safe to insert commands. Strip ANSI CSI escapes first.
   const plain=serialWindow.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g,'');
   if(!consoleReady&&/(?:^|[\r\n])tc@box:[^\r\n]*\$ $/.test(plain)){
     consoleReady=true;
     onConsoleReady();
     updateReady();
     // Welcome at the first usable CLI prompt, independently of the
     // file service. A later Files-ready event never replays the notice.
     if(!graphical){extensionNotice.hide(true);shareNotice.show();}
   }
 }
 function updateReady() {
   if(!active)return;
   if(graphical&&!desktopIsReady){
     if(consoleReady||filesAreReady){onStatus('Starting graphical desktop…','busy');$('boot-message').textContent='Launching the graphical desktop…';}
     return;
   }
   if(!graphical&&!consoleReady){
     if(filesAreReady)onStatus('Shared folder ready · starting terminal…','busy');
     return;
   }
   hideOverlay();
   extensionNotice.hide();
   $('runtime-badge').dataset.ready='true';
   onStatus(graphical?(filesAreReady?'Desktop ready':'Desktop ready · preparing files…'):(filesAreReady?'Linux ready · shared folder: ~/share':'Linux ready · preparing files…'),filesAreReady?'success':'busy');
   if(filesAreReady&&consoleReady)active=false;
 }
 function filesReady(){filesAreReady=true;updateReady();}
 function desktopReady(){desktopIsReady=true;updateReady();}
 function reset() {
   active=false;consoleReady=false;outputSeen=false;desktopIsReady=false;filesAreReady=false;downloading=false;extensionsSeen=false;extensionNotice.hide(true);shareNotice.hide(true);resetUsbNotice();hideOverlay();
 }
 return {begin,advance,downloadProgress,serialByte,filesReady,desktopReady,usbState,reset,isDesktopReady:()=>desktopIsReady,isActive:()=>active,consoleReady:()=>consoleReady};
}
