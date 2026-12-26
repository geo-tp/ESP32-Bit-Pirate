// Browser UI and xterm palettes share the same preference. Changing the
// theme updates the existing terminal; it does not restart Linux.
const DARK={background:'#101010',foreground:'#e0e0e0'};
const LIGHT={
  background:'#f7faf8',foreground:'#26372d',cursor:'#235f40',cursorAccent:'#ffffff',
  selectionBackground:'#d1e8d8',selectionForeground:'#173a26',
  black:'#26352b',red:'#a72929',green:'#216a42',yellow:'#805407',
  blue:'#1f5594',magenta:'#843d86',cyan:'#126873',white:'#526158',
  brightBlack:'#64746a',brightRed:'#bd3434',brightGreen:'#237a49',brightYellow:'#985c0d',
  brightBlue:'#2869ac',brightMagenta:'#a24fa1',brightCyan:'#167e88',brightWhite:'#25352b'
};
export function terminalTheme(theme){return {...(theme==='light'?LIGHT:DARK)};}
export function attachThemeToggle(term,button){
  const root=document.documentElement;
  function apply(theme,remember=false){
    root.dataset.theme=theme;
    term.options.theme=terminalTheme(theme);
    const label=theme==='light'?'Switch to dark theme':'Switch to light theme';
    button.title=label;
    button.setAttribute('aria-label',label);
    if(remember)try{localStorage.setItem('bitpirate-theme',theme);}catch{}
  }
  apply(root.dataset.theme==='light'?'light':'dark');
  button.addEventListener('click',()=>apply(root.dataset.theme==='light'?'dark':'light',true));
  // Other Bit Pirate web tools may share this preference on the same origin.
  window.addEventListener('storage',event=>{
    if(event.key==='bitpirate-theme'&&['dark','light'].includes(event.newValue))apply(event.newValue);
  });
}
