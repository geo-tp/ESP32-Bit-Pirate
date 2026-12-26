// Apply the saved visual preference before CSS paints. No user files or
// VM state are ever placed in browser preference storage.
try{
  const saved=localStorage.getItem('bitpirate-theme');
  document.documentElement.dataset.theme=saved==='light'?'light':'dark';
}catch{
  document.documentElement.dataset.theme='dark';
}
