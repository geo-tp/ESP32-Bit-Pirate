# xterm.js distribution notices

The bundled files are from the following exact npm releases. Both use the MIT
license; the original copyright notices and complete license texts are
included alongside the JavaScript and CSS assets.

| Component | Exact published package | Original license |
| --- | --- | --- |
| @xterm/xterm 5.5.0 | [npm archive](https://registry.npmjs.org/@xterm/xterm/-/xterm-5.5.0.tgz) | [LICENSE-xterm-5.5.0.txt](LICENSE-xterm-5.5.0.txt) |
| @xterm/addon-fit 0.10.0 | [npm archive](https://registry.npmjs.org/@xterm/addon-fit/-/addon-fit-0.10.0.tgz) | [LICENSE-addon-fit-0.10.0.txt](LICENSE-addon-fit-0.10.0.txt) |

Source project: <https://github.com/xtermjs/xterm.js>.

Verification: `xterm.css` is byte-identical to the CSS in the npm package.
The two minified JavaScript files are byte-identical to their package
`lib/*.js` files after removing only the jsDelivr explanatory header.
The release archive SHA-256 values are:

- @xterm/xterm: `bd954fa721872170188cc5d7e83e88db3c83c9a18a4e8d24c2783d26491f59d2`
- @xterm/addon-fit: `917ac44972453d5eed52edc1e50260c76398ce48cf2290c2e60671102bba0b33`

Retain these notices when redistributing the vendored files.
