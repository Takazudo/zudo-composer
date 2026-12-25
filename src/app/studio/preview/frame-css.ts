/** Added to the shown page while it is in the editor. Outlines only: nothing here may move the page's own layout. */
export const FRAME_CSS = `
html { scrollbar-width: thin; scrollbar-color: #48635f55 transparent; scroll-behavior: auto !important; overscroll-behavior: contain; }
[data-zc-edit], [data-zc-edit] * { cursor: pointer !important; }
html[data-zc-marks] [data-zc-edit] { outline: 2px dashed #3571d6aa; outline-offset: 4px; box-shadow: inset 0 0 0 999px #3986ff09; }
[data-zc-edit][data-zc-same] { outline: 2px dashed #356fc2 !important; outline-offset: 4px; }
[data-zc-edit][data-zc-focus], [data-zc-edit][data-zc-hover] { outline: 2.5px solid #1b69dc !important; outline-offset: 4px; box-shadow: inset 0 0 0 999px #3986ff16 !important; }
[data-zc-focus] [data-zc-field] { outline: 2px solid #2681fa; outline-offset: 2px; border-radius: 2px; }
[data-zc-spot] { outline: 3px solid #3575ce !important; outline-offset: 3px; }
html[data-zc-small] [data-zc-edit][data-zc-hover], html[data-zc-small] [data-zc-edit][data-zc-focus] { outline-width: 4px !important; }
`;
