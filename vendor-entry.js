// vendor-entry.js — build-time entry for the local Material Web bundle.
// Build: npx esbuild vendor-entry.js --bundle --format=iife --minify --outfile=vendor/material.js
// Loaded from index.html as a classic <script> so the app works from file://
import '@material/web/button/filled-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/chips/filter-chip.js'; // note: 'chips' (plural) in @material/web v2.x
import '@material/web/slider/slider.js';
import '@material/web/switch/switch.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/tabs/tabs.js';          // round 11: multi-bike tab strip
import '@material/web/tabs/primary-tab.js';  // round 11: one md-primary-tab per bike
