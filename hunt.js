/* Hunt log: marks (flushes, harvests, truck, cover…) and recorded GPS tracks.
 * Everything is stored on this device (IndexedDB), so it works with no signal.
 * GPX export/import is for backup and moving data between devices.
 * Depends on globals from app.js: map, $, esc, toast, fmtDate, identify,
 * showSheet, clearHighlight, highlight, settings, save, startLocating, lastFix, watching.
 */
'use strict';

const Hunt = (() => {
  // Hand-drawn bird icons (side view, facing left), 48 x 48 grid.
  const BIRD_SVG = {
    // Ring-necked pheasant rooster standing in profile (original artwork, realistic plumage):
    // iridescent green head, ear tufts, big red face, white ring, scalloped copper breast,
    // golden spotted flanks, buff wing coverts, blue-gray rump, long barred golden tail.
    rooster: `<svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M29.5 26.4C35 25.2 40.4 23.6 45.6 21l.3.9C40.8 24.8 35.4 27 30 28.4z" fill="#a87a3e"/>
      <path d="M28.2 22.8C35 20.6 41.4 17.8 47.8 13.4l.2 1.1C41.8 19.4 35.8 23 30 26.8z" fill="#cfa158"/>
      <path d="M29.4 24.6C35.6 22.2 41.6 19 47.8 14" stroke="#8a6232" stroke-width=".5" fill="none"/>
      <g stroke="#3a2410" stroke-width=".5" opacity=".85" stroke-linecap="round"><path d="m31.4 22.6.9 1.9"/><path d="m34.2 21.5.9 1.8"/><path d="m37 20.2.8 1.7"/><path d="m39.7 18.8.8 1.5"/><path d="m42.3 17.3.7 1.4"/><path d="m44.8 15.8.6 1.2"/></g>
      <g stroke="#3a2410" stroke-width=".45" opacity=".8" stroke-linecap="round"><path d="m33.4 25.6.5 1.2"/><path d="m36.6 24.8.4 1.1"/><path d="m39.8 23.8.4 1"/><path d="m42.8 22.6.4.9"/></g>
      <ellipse cx="30.2" cy="21.6" rx="3.8" ry="3" fill="#7f9690"/>
      <path d="M11 24.5C10.6 18.6 16.5 15.6 23.5 16c6.5.4 10.4 3.4 10 8-.5 5-7.4 7.6-14.6 7.2-5-.3-7.8-2.9-7.9-6.7z" fill="#c76a26"/>
      <path d="M11 24.5c-.4-4.4 2.6-7.2 6.4-8 1.4 3 1.6 6.4.4 9.6-1.2 3-3.4 4.6-5.4 4.4C11.6 29.3 11 27 11 24.5z" fill="#9a3c14"/>
      <path d="M20 27.5c4.4.6 9.4-.4 13-3.6-.6 4-6.6 6.6-13 6.2z" fill="#dca148"/>
      <g fill="none" stroke="#2a1309" stroke-width=".75" stroke-linecap="round">
        <path d="M12.6 21.2c.5.6 1.2.6 1.7 0M15.2 19.4c.5.6 1.2.6 1.7 0M12.4 24.6c.5.6 1.2.6 1.7 0M15.2 22.8c.5.6 1.2.6 1.7 0M13.4 27.8c.5.6 1.2.6 1.7 0M16.2 26.2c.5.6 1.2.6 1.7 0"/>
      </g>
      <g fill="#24120a"><circle cx="21.5" cy="28.6" r=".6"/><circle cx="24.4" cy="28.9" r=".6"/><circle cx="27.3" cy="28.2" r=".6"/><circle cx="30" cy="26.9" r=".55"/><circle cx="23" cy="26.8" r=".55"/><circle cx="26" cy="26.7" r=".55"/><circle cx="28.8" cy="25.4" r=".5"/></g>
      <path d="M18.5 19.2c4-2.6 9.6-2.6 13.4.8-3.6 2.8-9.4 3-13.4-.8z" fill="#c9a87a"/>
      <g stroke="#5a3a1c" stroke-width=".55" fill="none" stroke-linecap="round"><path d="M20.4 19.4c3 .9 6.6 1 9.6.2"/><path d="M21.8 20.8c2.6.6 5.4.6 7.8 0"/></g>
      <g fill="#3a2410"><circle cx="22" cy="18.6" r=".45"/><circle cx="25" cy="18" r=".45"/><circle cx="28" cy="18.4" r=".45"/></g>
      <path d="M7.6 10.8c-.5 4.2.4 8 3.2 11.2 1.8-.6 3.6-1.8 5-3.2-2.5-2.3-3.8-5.2-4-8.4z" fill="#1e5a4c"/>
      <path d="M8.4 12.6c-.2 3 .7 5.6 2.5 7.8" stroke="#6a3c8a" stroke-width="1.2" fill="none" opacity=".7"/>
      <path d="M7.9 17.4c1.9.6 4 .4 5.7-.6" stroke="#fff" stroke-width="2" stroke-linecap="round" fill="none"/>
      <ellipse cx="9.4" cy="8.8" rx="3.1" ry="2.7" fill="#1b4a40"/>
      <path d="M7.6 7c1.2-1 2.8-1.1 4.1-.4" stroke="#5aa58a" stroke-width=".7" fill="none"/>
      <path d="m11 6.6 2.4-1.4-1 2.3zM9.8 6.3l1.2-2 .2 2.3z" fill="#1b4a40"/>
      <path d="M6.8 8.1c1.1-1.3 3-1.3 3.7.2.6 1.3-.2 2.8-1.5 2.9-1.2.1-2.4-1.2-2.2-3.1z" fill="#d1121e"/>
      
      <circle cx="8.7" cy="9" r=".55" fill="#111"/><circle cx="8.55" cy="8.85" r=".17" fill="#fff"/>
      <path d="m6.8 9.4-2.6.8 2.6.8z" fill="#efe0b0"/>
      <g stroke="#7d7466" stroke-width="1.1" stroke-linecap="round" fill="none"><path d="m18.5 30.8-.5 6.4m0 0-2.3 1m2.3-1 2.1.9"/><path d="m23.4 31.2.6 6m0 0-2.1 1m2.1-1 2.2.8"/></g>
      <g stroke="#c9a25a" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".9"><path d="M12 45c.3-3.4-.5-6.4-2-8.6M14.6 45c.4-3.2 1.6-5.8 3.4-7.6M17.4 45c0-2.8.6-5 1.8-6.8M22 45c-.2-2.8-1-5-2.4-6.6M25.6 45c.4-3 1.6-5.4 3.4-7M29 45c.2-2.6-.4-4.8-1.6-6.4M33 45c.6-2.4 1.8-4.2 3.6-5.4M38 45c-.2-2-.9-3.6-2-4.8"/></g>
    </svg>`,
    // Hen pheasant standing in grass (matches the rooster): mottled buff with dark arrowhead spots, pale face, barred tail.
    hen: `<svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M28.4 23.2C33.6 21 38.4 18.4 43.4 14.6l.3 1C39.2 19.8 34.4 23 29.8 26.4z" fill="#b48a55"/>
      <path d="M29.2 24.6C34 22.4 38.6 19.6 43.4 15.1" stroke="#7a5a32" stroke-width=".5" fill="none"/>
      <g stroke="#3a2410" stroke-width=".55" stroke-linecap="round" opacity=".85"><path d="m31.2 22.6.8 1.7"/><path d="m33.8 21.3.8 1.6"/><path d="m36.4 19.8.7 1.5"/><path d="m38.9 18.2.6 1.4"/><path d="m41.2 16.6.6 1.2"/></g>
      <path d="M11 24.5C10.6 18.6 16.5 15.6 23.5 16c6.5.4 10.4 3.4 10 8-.5 5-7.4 7.6-14.6 7.2-5-.3-7.8-2.9-7.9-6.7z" fill="#c9a26b"/>
      <path d="M13 27c2.6 2.4 6.8 3.4 11.4 3 3.8-.4 6.8-2 8-4.4-.8 3.6-6 5.8-11.4 5.4-4.4-.3-7.4-1.8-8-4z" fill="#8f6a3c" opacity=".6"/>
      <path d="M14.5 19.6c2.8-2 6.4-2.8 10-2.4" stroke="#ead2a0" stroke-width="1.3" fill="none" opacity=".7" stroke-linecap="round"/>
      <g fill="#4e3216">
        <path d="m13.4 22 1 1.6 1-1.6-1 .5z"/><path d="m16.6 20.6 1 1.6 1-1.6-1 .5z"/><path d="m13.8 25.6 1 1.6 1-1.6-1 .5z"/><path d="m17 24.4 1 1.6 1-1.6-1 .5z"/>
        <path d="m20.4 26.6 1 1.6 1-1.6-1 .5z"/><path d="m23.8 27 1 1.6 1-1.6-1 .5z"/><path d="m27.2 26.4 1 1.5 1-1.5-1 .5z"/><path d="m30.2 25 .9 1.4.9-1.4-.9.4z"/>
        <path d="m16.8 28.2.9 1.4.9-1.4-.9.4z"/><path d="m21 29.6.9 1.4.9-1.4-.9.4z"/><path d="m25 29.6.9 1.4.9-1.4-.9.4z"/>
      </g>
      <path d="M18.5 19.2c4-2.6 9.6-2.6 13.4.8-3.6 2.8-9.4 3-13.4-.8z" fill="#a98256"/>
      <g stroke="#4e3216" stroke-width=".55" fill="none" stroke-linecap="round"><path d="M20.4 19.4c3 .9 6.6 1 9.6.2"/><path d="M21.8 20.8c2.6.6 5.4.6 7.8 0"/></g>
      <g fill="#3a2410"><circle cx="22" cy="18.6" r=".45"/><circle cx="25" cy="18" r=".45"/><circle cx="28" cy="18.4" r=".45"/></g>
      <path d="M7.6 10.8c-.5 4.2.4 8 3.2 11.2 1.8-.6 3.6-1.8 5-3.2-2.5-2.3-3.8-5.2-4-8.4z" fill="#c4a06e"/>
      <g fill="#6b4a26" opacity=".8"><circle cx="9.4" cy="14" r=".45"/><circle cx="10.6" cy="16.4" r=".45"/><circle cx="12.4" cy="18.6" r=".45"/><circle cx="11" cy="12.6" r=".4"/><circle cx="13" cy="15.4" r=".4"/></g>
      <ellipse cx="9.4" cy="8.8" rx="3.1" ry="2.7" fill="#b48a58"/>
      <path d="M7.4 7.4c1.2-1 3-1.2 4.4-.4" stroke="#6b4a26" stroke-width=".8" fill="none"/>
      <path d="M7 9.6c.9.6 2.2.7 3.2.2" stroke="#e8d3a8" stroke-width=".8" fill="none"/>
      <circle cx="8.7" cy="8.8" r=".55" fill="#111"/><circle cx="8.55" cy="8.65" r=".17" fill="#fff"/>
      <path d="m6.6 9.2-2.4.8 2.4.8z" fill="#d9c79a"/>
      <g stroke="#7d7466" stroke-width="1.1" stroke-linecap="round" fill="none"><path d="m18.5 30.8-.5 6.4m0 0-2.3 1m2.3-1 2.1.9"/><path d="m23.4 31.2.6 6m0 0-2.1 1m2.1-1 2.2.8"/></g>
      <g stroke="#c9a25a" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".9"><path d="M12 45c.3-3.4-.5-6.4-2-8.6M14.6 45c.4-3.2 1.6-5.8 3.4-7.6M17.4 45c0-2.8.6-5 1.8-6.8M22 45c-.2-2.8-1-5-2.4-6.6M25.6 45c.4-3 1.6-5.4 3.4-7M29 45c.2-2.6-.4-4.8-1.6-6.4M33 45c.6-2.4 1.8-4.2 3.6-5.4M38 45c-.2-2-.9-3.6-2-4.8"/></g>
    </svg>`,
    // Northern bobwhite (male): plump rufous body with white-and-black flank scallops, mottled back,
    // white eyebrow and throat, black eye line and collar, short gray tail.
    covey: `<svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M33 25c2.6-.6 4.6-.4 6.4.4-1.4 1.6-3.6 2.6-6 2.6z" fill="#7d7a72"/>
      <path d="M12.6 27.5c-.4-7 5.6-11.4 12.6-11 7 .4 11 4.6 10.2 10.4-.8 6-7.4 9-13.8 8.4-5.6-.5-8.8-3.6-9-7.8z" fill="#9a5a30"/>
      <path d="M14 31c3 3 8 4.2 12.6 3.6 4-.6 7.4-2.6 8.6-5.6-.8 4.4-6.4 7.4-12.6 7-4.6-.3-7.6-2.2-8.6-5z" fill="#5e3216" opacity=".6"/>
      <path d="M13.4 28c.4 3.6 3.2 6 7 6.6 2.6.4 5-.4 6.4-2-3.6.6-7.4-.4-10-2.6-1.4-1.2-2.6-1.6-3.4-2z" fill="#eadfc6"/>
      <g fill="none" stroke="#2a1a10" stroke-width=".7" stroke-linecap="round"><path d="M15 29.4c.5.6 1.2.6 1.7 0M17.6 31.2c.5.6 1.2.6 1.7 0M20.4 32.4c.5.6 1.2.6 1.7 0M23.2 32.8c.5.5 1.1.5 1.6 0M16.4 27.4c.5.6 1.2.6 1.7 0M19.2 29.6c.5.6 1.2.6 1.7 0M22 30.8c.5.6 1.2.6 1.7 0"/></g>
      <g stroke="#f2e8d2" stroke-width="1" stroke-linecap="round"><path d="M22 23.6l6 1.6M23 26.2l6.4 1.2M24.6 28.8l5.6.6"/></g>
      <g stroke="#4a2410" stroke-width=".6" stroke-linecap="round"><path d="M22.4 24.8l5.6 1.4M23.6 27.4l5.8 1"/></g>
      <path d="M20 19.4c4.6-2.6 10.6-2.2 14.2 1.8-3.8 2.4-9.8 2.4-14.2-1.8z" fill="#7a5a3c"/>
      <g fill="#2a1a10" opacity=".75"><circle cx="24" cy="19.4" r=".55"/><circle cx="27.4" cy="19" r=".55"/><circle cx="30.6" cy="19.8" r=".5"/><circle cx="25.8" cy="21" r=".45"/><circle cx="29" cy="21.2" r=".45"/></g>
      <path d="M17 21.2c2.4-1.2 5.6-1.8 8.6-1.2" stroke="#c98a58" stroke-width="1.2" fill="none" opacity=".7" stroke-linecap="round"/>
      <circle cx="13.6" cy="18.4" r="5.2" fill="#8a4a24"/>
      <path d="M11 13.6c1.6-1.4 4-1.6 5.8-.6l.6-1.6-2.6.2z" fill="#6e3a1a"/>
      <path d="M9.6 16.4c2-.6 4.6-.6 7.2.4" stroke="#fff" stroke-width="1.5" stroke-linecap="round" fill="none"/>
      <path d="M9.4 17.8c2 0 4.2.2 6.4 1.2" stroke="#1a120c" stroke-width="1.1" stroke-linecap="round" fill="none"/>
      <path d="M9.2 19.4c.8 2.2 2.6 3.4 5 3.4" stroke="#fff" stroke-width="1.8" stroke-linecap="round" fill="none"/>
      <path d="M10.4 23.4c2 .6 4 .4 5.8-.6" stroke="#1a120c" stroke-width="1" stroke-linecap="round" fill="none"/>
      <circle cx="11" cy="17.9" r=".6" fill="#111"/>
      <path d="m8.8 18.6-2.4.6 2.4 1.2z" fill="#3a3430"/>
      <g stroke="#9a8a74" stroke-width="1" stroke-linecap="round" fill="none"><path d="m20.6 35 -.3 3.4m0 0-1.9.8m1.9-.8 1.7.7"/><path d="m24.4 35.2.4 3.2m0 0-1.8.8m1.8-.8 1.8.6"/></g>
      <g stroke="#c9a25a" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".9"><path d="M12 45c.3-3.4-.5-6.4-2-8.6M14.6 45c.4-3.2 1.6-5.8 3.4-7.6M17.4 45c0-2.8.6-5 1.8-6.8M22 45c-.2-2.8-1-5-2.4-6.6M25.6 45c.4-3 1.6-5.4 3.4-7M29 45c.2-2.6-.4-4.8-1.6-6.4M33 45c.6-2.4 1.8-4.2 3.6-5.4M38 45c-.2-2-.9-3.6-2-4.8"/></g>
    </svg>`,
    // Greater prairie-chicken (displaying male): barred brown body, short dark tail cocked up,
    // long dark pinnae raised over the head, yellow-orange eye comb, inflated orange neck sac.
    grouse: `<svg viewBox="0 0 48 48" aria-hidden="true">
      <path d="M31 23c1.6-2.8 4-5 7-6.4 1.2 1.2 1.2 2.8.2 4.4-1.6 2-4 3-7.2 3.2z" fill="#2e2016"/><path d="M33 21.6c1.4-1.2 2.8-2 4.4-2.6" stroke="#8a6a44" stroke-width=".5" fill="none"/>
      <path d="M11.6 25.6C11 19.6 16.8 16 23.6 16.2c6.8.2 11.2 3.4 10.8 8.6-.4 5.4-7 8.4-14 7.8-5-.4-8.4-3-8.8-7z" fill="#a8824e"/>
      <g stroke="#3e2a16" stroke-width="1.1" stroke-linecap="round" fill="none">
        <path d="M14 21.4c2.6-.6 5.4-.6 8 .2M24.6 20c2.6-.2 5 .2 7.2 1.2M12.6 24.8c3.2-.6 6.4-.4 9.4.6M24.6 23.6c2.8 0 5.6.4 8 1.6M13.2 28.2c3-.2 6 .2 8.8 1.2M24.4 27c2.6.2 5 .8 7 2M17 31c2.6.2 5 .6 7.2 1.2"/>
      </g>
      <path d="M13 28.6c2.6 2.6 6.8 3.8 11.4 3.4 4-.3 7.4-2 9-4.6-.6 4-6.6 6.6-12.4 6-4.4-.4-7.2-2.2-8-4.8z" fill="#4e3418" opacity=".55"/>
      <path d="M14.8 19.4c2.8-1.8 6.4-2.6 10-2.2" stroke="#e3c48c" stroke-width="1.3" fill="none" opacity=".7" stroke-linecap="round"/>
      <path d="M8.4 12.4c-.4 4 .8 7.6 3.8 10.4 1.8-.6 3.8-1.8 5.2-3.2-2.6-2-4-4.8-4.4-7.8z" fill="#a8824e"/>
      <g stroke="#3e2a16" stroke-width=".8" stroke-linecap="round"><path d="M9.2 15.4h3M9.8 17.8h3.6M11 20.2h3.6"/></g>
      <ellipse cx="14.2" cy="18.2" rx="2.8" ry="2.4" fill="#f08a1c"/>
      <path d="M13 17.4c.8-.6 1.8-.6 2.6 0" stroke="#ffc46a" stroke-width=".6" fill="none"/>
      <path d="M11.4 10.4c1-2.6 3-4.8 5.8-6.2 1.2-.6 2.2-.4 2.4.4.2.9-.4 1.6-1.4 2.2-2.4 1.4-4.4 2.8-6 4.6z" fill="#2a1c12"/><path d="M11.8 11.6c1.6-1.8 3.8-3.2 6.4-3.8 1-.2 1.8.2 1.8.9 0 .8-.6 1.3-1.6 1.5-2.4.5-4.6 1.4-6.6 2.6z" fill="#3a2818"/><path d="M13 9.4c1.4-1.6 3-2.8 4.8-3.6" stroke="#6a523a" stroke-width=".4" fill="none"/>
      <ellipse cx="9.8" cy="10.6" rx="3.2" ry="2.8" fill="#9c7646"/>
      <path d="M7.8 9.2c1.2-.8 2.8-.9 4.2-.2" stroke="#3e2a16" stroke-width=".8" fill="none"/>
      <path d="M8 8.6c1-1 2.4-1.2 3.6-.6" stroke="#f5b82a" stroke-width="1.2" stroke-linecap="round" fill="none"/>
      <circle cx="9.2" cy="10.4" r=".55" fill="#111"/><circle cx="9.05" cy="10.25" r=".17" fill="#fff"/>
      <path d="M7.4 11.6c.8.6 1.8.8 2.8.6" stroke="#3e2a16" stroke-width=".7" fill="none"/>
      <path d="m6.9 10.8-2.4.7 2.4 1z" fill="#5a4a38"/>
      <g stroke="#b8a68a" stroke-width="1.6" stroke-linecap="round" fill="none"><path d="m19.4 32.4-.4 4.8"/><path d="m24 32.6.4 4.6"/></g>
      <g stroke="#7d7466" stroke-width="1" stroke-linecap="round" fill="none"><path d="M19 37.2l-2.2 1M19 37.2l2 .9M24.4 37.2l-2 1M24.4 37.2l2.1.8"/></g>
      <g stroke="#c9a25a" stroke-width=".9" stroke-linecap="round" fill="none" opacity=".9"><path d="M12 45c.3-3.4-.5-6.4-2-8.6M14.6 45c.4-3.2 1.6-5.8 3.4-7.6M17.4 45c0-2.8.6-5 1.8-6.8M22 45c-.2-2.8-1-5-2.4-6.6M25.6 45c.4-3 1.6-5.4 3.4-7M29 45c.2-2.6-.4-4.8-1.6-6.4M33 45c.6-2.4 1.8-4.2 3.6-5.4M38 45c-.2-2-.9-3.6-2-4.8"/></g>
    </svg>`,
  };

  const TYPES = {
    rooster: { label: 'Rooster flush',    svg: BIRD_SVG.rooster, color: '#b5541c' },
    hen:     { label: 'Hen flush',        svg: BIRD_SVG.hen,     color: '#c9a227' },
    covey:   { label: 'Quail covey',      svg: BIRD_SVG.covey,   color: '#6b4f2a' },
    grouse:  { label: 'Grouse / chicken', svg: BIRD_SVG.grouse, color: '#7a6a3a' },
    harvest: { label: 'Bird harvested',   emoji: '🎯', color: '#2e8b3a' },
    truck:   { label: 'Truck / parking',  emoji: '🛻', color: '#1a73e8' },
    cover:   { label: 'Good cover',       emoji: '🌾', color: '#8a9a2a' },
    note:    { label: 'Note',             emoji: '📍', color: '#555555' },
  };
  const typeOf = (t) => TYPES[t] || TYPES.note;
  /** Icon markup for a mark type: the bird drawing if there is one, else the emoji. */
  const glyph = (t) => typeOf(t).svg || typeOf(t).emoji;
  /** Emoji prefix for plain-text messages (bird drawings can't go in text). */
  const textIcon = (t) => (typeOf(t).emoji ? typeOf(t).emoji + ' ' : '');
  const newId = (p) => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const miles = (m) => (m / 1609.344).toFixed(2) + ' mi';
  const duration = (ms) => {
    const s = Math.max(0, Math.round(ms / 1000));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
  };
  const when = (t) => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });

  // ---------------- Storage ----------------
  let dbPromise;
  function db() {
    if (!dbPromise) {
      dbPromise = new Promise((resolve, reject) => {
        const req = indexedDB.open('upland-hunt', 2);
        req.onupgradeneeded = () => {
          const d = req.result;
          for (const [name, keyPath] of [['markers', 'id'], ['tracks', 'id'], ['owners', 'key']]) {
            if (!d.objectStoreNames.contains(name)) d.createObjectStore(name, { keyPath });
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbPromise;
  }
  async function tx(store, mode, fn) {
    const d = await db();
    return new Promise((resolve, reject) => {
      const t = d.transaction(store, mode);
      const req = fn(t.objectStore(store));
      t.oncomplete = () => resolve(req && req.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  }
  const getAll = (store) => tx(store, 'readonly', s => s.getAll());
  const put = (store, v) => tx(store, 'readwrite', s => s.put(v));
  const del = (store, id) => tx(store, 'readwrite', s => s.delete(id));

  // ---------------- Map layers ----------------
  map.createPane('hunt'); map.getPane('hunt').style.zIndex = 435;
  const layer = L.featureGroup();
  const markerLayers = new Map();
  const trackLines = new Map();
  let markers = [], tracks = [];

  if (settings.hunt === undefined) settings.hunt = true;
  function setVisible(on) {
    settings.hunt = on; save();
    $('hunt-on').checked = on;
    if (on) layer.addTo(map); else map.removeLayer(layer);
  }

  function icon(type) {
    const t = typeOf(type);
    return L.divIcon({
      className: 'hunt-icon', html: `<span style="border-color:${t.color}">${glyph(type)}</span>`,
      iconSize: [34, 34], iconAnchor: [17, 17],
    });
  }

  function drawMarker(m) {
    const mk = L.marker([m.lat, m.lng], { icon: icon(m.type), keyboard: false, title: typeOf(m.type).label });
    mk.on('click', () => showMarker(m.id));
    mk.on('dragend', async () => {
      const ll = mk.getLatLng();
      m.lat = +ll.lat.toFixed(6); m.lng = +ll.lng.toFixed(6);
      mk.dragging.disable();
      await put('markers', m);
      toast('Mark moved');
    });
    mk.addTo(layer);
    markerLayers.set(m.id, mk);
  }

  const lineStyle = (live) => ({
    pane: 'hunt', color: live ? '#ff2d55' : '#d63af9', weight: live ? 5 : 4, opacity: 0.9, bubblingMouseEvents: false,
  });
  function drawTrack(t) {
    const line = L.polyline(t.points.map(p => [p[0], p[1]]), lineStyle(false));
    line.on('click', () => showTrack(t.id));
    line.addTo(layer);
    trackLines.set(t.id, line);
  }

  // ---------------- Automatic details (place, habitat, crop, weather) ----------------
  const COUNTED = { rooster: 'Roosters', hen: 'Hens', covey: 'Birds in covey', grouse: 'Birds', harvest: 'Birds taken' };
  const WX = (c) => c === 0 ? 'Clear' : c <= 2 ? 'Partly cloudy' : c === 3 ? 'Overcast' : c <= 48 ? 'Fog'
    : c <= 57 ? 'Drizzle' : c <= 67 ? 'Rain' : c <= 77 ? 'Snow' : c <= 82 ? 'Rain showers' : c <= 86 ? 'Snow showers' : 'Thunderstorm';
  const compass = (deg) => ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'][Math.round(((deg % 360) + 360) % 360 / 45) % 8];

  /** Weather at a place and time (Open-Meteo, hourly, up to ~3 months back). Needs a signal. */
  async function weatherAt(latlng, time) {
    if (!navigator.onLine || Date.now() - time > 90 * 864e5) return null;
    const day = new Date(time).toISOString().slice(0, 10);
    const q = new URLSearchParams({
      latitude: latlng.lat.toFixed(3), longitude: latlng.lng.toFixed(3),
      hourly: 'temperature_2m,wind_speed_10m,wind_direction_10m,weather_code',
      temperature_unit: 'fahrenheit', wind_speed_unit: 'mph', timezone: 'GMT', start_date: day, end_date: day,
    });
    try {
      const j = await withTimeout(fetch(`https://api.open-meteo.com/v1/forecast?${q}`).then(r => r.json()), 10000);
      const h = j.hourly;
      if (!h || !h.time) return null;
      let best = 0;
      h.time.forEach((t, i) => { if (Math.abs(Date.parse(t + 'Z') - time) < Math.abs(Date.parse(h.time[best] + 'Z') - time)) best = i; });
      return {
        tempF: Math.round(h.temperature_2m[best]), windMph: Math.round(h.wind_speed_10m[best]),
        windFrom: compass(h.wind_direction_10m[best]), sky: WX(h.weather_code[best]),
      };
    } catch (e) { return null; }
  }
  const weatherText = (w) => w ? `${w.tempF}°F · wind ${w.windFrom} ${w.windMph} mph · ${w.sky}` : '';

  /** Crop or cover at a point from the newest USDA Cropland Data Layer. Needs a signal. */
  async function cropAt(latlng) {
    if (!navigator.onLine) return null;
    try {
      const { classes, latestYear } = await cdlInfo();
      const params = new URLSearchParams({
        geometry: JSON.stringify({ x: latlng.lng, y: latlng.lat, spatialReference: { wkid: 4326 } }),
        geometryType: 'esriGeometryPoint', time: String(Date.UTC(latestYear, 0, 1)),
        returnGeometry: 'false', returnCatalogItems: 'false', f: 'json',
      });
      const r = await withTimeout(fetch(`${CDL_SVC}/identify?${params}`).then(x => x.json()), 10000);
      const c = classes[parseInt(r.value, 10)];
      return c ? `${c[0]} (${latestYear})` : null;
    } catch (e) { return null; }
  }

  /** Public area / walk-in / private parcel at a point. Works offline where data is saved. */
  async function placeAt(latlng) {
    const out = { areas: [], county: '', parcelId: '', owner: '' };
    try {
      const access = await accessAt(latlng);
      for (const { def, p } of access || []) {
        let name = p.AreaName;
        if (def.id === 'ofw') {
          const area = typeof berggrenAreaName === 'function' ? berggrenAreaName(p) : '';
          name = `Walk-in: ${String(p.ProgramBou || 'Open Fields & Waters').replace(/^OFW\s*/, '')}${area ? ` (Berggren ${area})` : ''}`;
        }
        if (name && !out.areas.includes(name)) out.areas.push(name);
        if (!out.county && p.County) out.county = p.County;
      }
    } catch (e) { /* no access data */ }
    try {
      const parcel = await parcelAt(latlng);
      if (parcel && typeof parcel === 'object') {
        const pp = parcel.properties;
        out.parcelId = pp.Parcel_ID || pp.State_PID || '';
        out.county = countyFromFips(pp.County_ID) || out.county;
        const o = owners.get(parcelKey(pp));
        if (o && o.name) out.owner = o.name;
      }
    } catch (e) { /* no parcel data */ }
    return out;
  }
  const placeText = (d) => d.areas && d.areas.length ? d.areas.join('; ')
    : d.parcelId ? `Private land, parcel ${d.parcelId}${d.owner ? ` (${d.owner})` : ''}` : '';

  /** Look up and save a mark's details. Safe to run again later (e.g. after recording offline). */
  async function enrichMark(m) {
    const ll = L.latLng(m.lat, m.lng);
    const [place, habitat, crop, weather] = await Promise.all([
      placeAt(ll),
      landuseAt(ll, HABITAT).then(h => h && h.name).catch(() => null),
      cropAt(ll),
      weatherAt(ll, m.time),
    ]);
    m.details = Object.assign({}, m.details, {
      place: placeText(place) || (m.details && m.details.place) || '',
      county: place.county || (m.details && m.details.county) || '',
      habitat: habitat || (m.details && m.details.habitat) || '',
      crop: crop || (m.details && m.details.crop) || '',
      weather: weather || (m.details && m.details.weather) || null,
      filled: Date.now(),
    });
    await put('markers', m);
    return m;
  }
  const needsDetails = (d) => !d || !d.weather || !d.crop;
  const enrichTried = new Set();

  // ---------------- Marks ----------------
  /** Where a new mark goes: your GPS spot if it's fresh, otherwise the map center. */
  function markPosition() {
    if (watching && lastFix && Date.now() - lastFix.time < 120000) return { latlng: lastFix.latlng, gps: true };
    return { latlng: map.getCenter(), gps: false };
  }

  async function addMarker(type, latlng) {
    const m = { id: newId('m'), type, lat: +latlng.lat.toFixed(6), lng: +latlng.lng.toFixed(6), time: Date.now(), note: '' };
    if (COUNTED[type] && type !== 'covey') m.count = 1;
    if (rec) m.trackId = rec.id; // marked while recording a hunt
    markers.push(m);
    await put('markers', m);
    if (!settings.hunt) setVisible(true);
    drawMarker(m);
    enrichMark(m).catch(() => {}); // fills in place, habitat, crop and weather in the background
    return m;
  }

  async function markHere(type) {
    const { latlng, gps } = markPosition();
    await addMarker(type, latlng);
    $('hunt-panel').hidden = true;
    toast(`${textIcon(type)}${typeOf(type).label} marked${gps ? '' : ' at the map center'}`);
  }

  function typeGrid(prefix) {
    return `<div class="type-grid">${Object.entries(TYPES).map(([k, t]) =>
      `<button class="type-btn" data-${prefix}="${k}"><span class="emo">${glyph(k)}</span>${esc(t.label)}</button>`).join('')}</div>`;
  }

  // Long-press (or right-click) the map to add a mark at that spot.
  function showAddSheet(latlng) {
    clearHighlight();
    L.circleMarker(latlng, { pane: 'highlight', radius: 6, color: '#fff', weight: 2, fillColor: '#ff2d55', fillOpacity: 1 }).addTo(highlight);
    showSheet(`<div class="headline">Add a mark here</div>${typeGrid('add')}`);
    $('sheet-body').querySelectorAll('[data-add]').forEach(b => {
      b.onclick = async () => {
        const type = b.dataset.add;
        await addMarker(type, latlng);
        clearHighlight();
        $('sheet').hidden = true;
        toast(`${textIcon(type)}${typeOf(type).label} marked`);
      };
    });
  }
  map.on('contextmenu', (e) => showAddSheet(e.latlng));

  function showMarker(id) {
    const m = markers.find(x => x.id === id);
    if (!m) return;
    const t = typeOf(m.type);
    const d = m.details || {};
    const track = m.trackId && tracks.find(x => x.id === m.trackId);
    clearHighlight();
    showSheet(`<div class="card" style="--c:${t.color}">
      <div class="kind">Hunt log mark</div>
      <h4><span class="emo-inline">${glyph(m.type)}</span> ${esc(t.label)}${m.count > 1 ? ` × ${m.count}` : ''}</h4>
      ${COUNTED[m.type] ? `<div class="count-row"><span>${COUNTED[m.type]}</span>
          <button class="btn small secondary" id="mk-minus" aria-label="Fewer">−</button>
          <b id="mk-count">${m.count || '—'}</b>
          <button class="btn small secondary" id="mk-plus" aria-label="More">+</button></div>` : ''}
      ${dl([
        ['When', esc(when(m.time))],
        ['Where', esc(d.place)],
        ['County', esc(d.county)],
        ['Habitat', d.habitat ? `${esc(d.habitat)} <small>(pheasant model)</small>` : ''],
        ['Crop / cover', esc(d.crop)],
        ['Weather', esc(weatherText(d.weather))],
        ['Hunt', track ? esc(track.name) : ''],
        ['GPS', `${m.lat.toFixed(5)}, ${m.lng.toFixed(5)}`],
      ])}
      ${needsDetails(d) ? `<div class="fine" id="mk-fill-row">${navigator.onLine ? 'Looking up details…' : 'Some details need a signal. Open this mark again when you have one.'}</div>` : ''}
      <textarea id="mk-note" class="text area" placeholder="Add a note (dog work, cover type, wind…)">${esc(m.note)}</textarea>
      <div class="btn-row">
        <button class="btn small" id="mk-save">Save note</button>
        <button class="btn small secondary" id="mk-land">What land is this?</button>
        <button class="btn small secondary" id="mk-move">Move</button>
        <button class="btn small danger" id="mk-del">Delete</button>
      </div>${googleMapsButtons(L.latLng(m.lat, m.lng))}</div>`);
    // Fill in missing details (e.g. a mark made with no signal) and refresh the card.
    if (needsDetails(d) && navigator.onLine && !enrichTried.has(m.id)) {
      enrichTried.add(m.id); // one try per mark per app session, so a failed lookup can't loop
      enrichMark(m).then(() => { if (!$('sheet').hidden && $('mk-note')) showMarker(m.id); }).catch(() => {});
    } else if (needsDetails(d) && $('mk-fill-row')) {
      $('mk-fill-row').textContent = navigator.onLine ? 'Some details weren\'t available for this spot.' : 'Some details need a signal. Open this mark again when you have one.';
    }
    const setCount = async (n) => {
      m.count = Math.max(1, n);
      $('mk-count').textContent = m.count;
      await put('markers', m);
    };
    if ($('mk-minus')) $('mk-minus').onclick = () => setCount((m.count || 1) - 1);
    if ($('mk-plus')) $('mk-plus').onclick = () => setCount((m.count || 0) + 1);
    $('mk-save').onclick = async () => {
      m.note = $('mk-note').value.trim();
      await put('markers', m);
      toast('Note saved');
    };
    $('mk-land').onclick = () => identify(L.latLng(m.lat, m.lng));
    $('mk-move').onclick = () => {
      $('sheet').hidden = true;
      markerLayers.get(m.id).dragging.enable();
      toast('Drag the mark to its new spot', 4000);
    };
    $('mk-del').onclick = async () => {
      if (!confirm(`Delete this ${t.label.toLowerCase()} mark?`)) return;
      await del('markers', m.id);
      markers = markers.filter(x => x.id !== m.id);
      layer.removeLayer(markerLayers.get(m.id));
      markerLayers.delete(m.id);
      $('sheet').hidden = true;
      toast('Mark deleted');
    };
  }

  // ---------------- Tracks ----------------
  let rec = null, recLine = null, recTimer = null, wakeLock = null, lastPersist = 0;
  const MIN_STEP_M = 8, MAX_ACCURACY_M = 50;

  async function requestWakeLock() {
    try { if ('wakeLock' in navigator && !wakeLock) wakeLock = await navigator.wakeLock.request('screen'); }
    catch (e) { /* not supported or denied */ }
    if (wakeLock) wakeLock.addEventListener('release', () => { wakeLock = null; });
  }
  // Save the track in progress often, so little is lost if the phone closes the app.
  let dirty = false;
  function persistRec() {
    if (rec && dirty) { dirty = false; lastPersist = Date.now(); put('tracks', rec); }
  }
  document.addEventListener('visibilitychange', () => {
    if (!rec) return;
    if (document.visibilityState === 'visible') requestWakeLock();
    else persistRec();
  });
  window.addEventListener('pagehide', persistRec);

  function beginRecording() {
    recLine = L.polyline(rec.points.map(p => [p[0], p[1]]), lineStyle(true)).addTo(map);
    startLocating(true);
    requestWakeLock();
    clearInterval(recTimer);
    recTimer = setInterval(updateRecUI, 1000);
    updateRecUI();
  }

  async function startTrack() {
    if (rec) return;
    rec = { id: newId('t'), name: '', start: Date.now(), end: null, points: [], distance: 0, recording: true };
    await put('tracks', rec);
    beginRecording();
    $('hunt-panel').hidden = true;
    toast('Recording your track. Keep the app open.', 4000);
  }

  map.on('locationfound', (e) => {
    if (!rec || e.accuracy > MAX_ACCURACY_M) return;
    const pts = rec.points;
    const last = pts[pts.length - 1];
    if (last) {
      const d = map.distance([last[0], last[1]], e.latlng);
      if (d < MIN_STEP_M) return;
      rec.distance += d;
    }
    pts.push([+e.latlng.lat.toFixed(6), +e.latlng.lng.toFixed(6), Date.now()]);
    recLine.addLatLng(e.latlng);
    dirty = true;
    if (Date.now() - lastPersist > 10000) persistRec();
  });

  async function stopTrack() {
    if (!rec) return;
    const t = rec;
    rec = null;
    clearInterval(recTimer);
    if (wakeLock) { wakeLock.release().catch(() => {}); wakeLock = null; }
    if (recLine) { map.removeLayer(recLine); recLine = null; }
    t.recording = false;
    t.end = Date.now();
    t.name = t.name || `Hunt ${when(t.start)}`;
    if (t.points.length < 2) {
      await del('tracks', t.id);
      toast('Track too short to save');
    } else {
      await put('tracks', t);
      tracks.push(t);
      if (!settings.hunt) setVisible(true);
      drawTrack(t);
      toast(`Saved "${t.name}" · ${miles(t.distance)}`, 4000);
      enrichTrack(t).catch(() => {}); // areas walked + weather, in the background
    }
    updateRecUI();
    render();
  }

  function updateRecUI() {
    if (rec && Date.now() - lastPersist > 10000) persistRec();
    const on = !!rec;
    $('rec-pill').hidden = !on;
    $('rec-idle').hidden = on;
    $('rec-live').hidden = !on;
    if ($('hval-track')) $('hval-track').textContent = on ? `● REC ${miles(rec.distance)}` : 'Not recording';
    if (on) {
      const stats = `${miles(rec.distance)} · ${duration(Date.now() - rec.start)}`;
      $('rec-pill').textContent = `● REC  ${stats}`;
      $('rec-stats').textContent = stats;
      $('rec-points').textContent = rec.points.length
        ? `${rec.points.length} GPS points`
        : 'Waiting for a good GPS signal…';
    }
  }

  function trackStats(t) {
    return `${fmtDate(t.start)} · ${miles(t.distance)} · ${duration((t.end || Date.now()) - t.start)}`;
  }

  async function renameTrack(t) {
    const name = prompt('Track name', t.name);
    if (name == null || !name.trim()) return;
    t.name = name.trim().slice(0, 60);
    await put('tracks', t);
    render();
  }

  async function deleteTrack(t) {
    if (!confirm(`Delete track "${t.name}"?`)) return;
    await del('tracks', t.id);
    tracks = tracks.filter(x => x.id !== t.id);
    layer.removeLayer(trackLines.get(t.id));
    trackLines.delete(t.id);
    $('sheet').hidden = true;
    render();
    toast('Track deleted');
  }

  function viewTrack(t) {
    if (!settings.hunt) setVisible(true);
    map.fitBounds(trackLines.get(t.id).getBounds(), { padding: [40, 40], maxZoom: 17 });
  }

  /** Areas and counties a track passed through, plus weather at the start. Safe to rerun. */
  async function enrichTrack(t) {
    const pts = t.points;
    // Sample about every 200 m (at most 40 lookups) along the track.
    const samples = [];
    let acc = 0;
    for (let i = 0; i < pts.length; i++) {
      if (i > 0) acc += map.distance([pts[i - 1][0], pts[i - 1][1]], [pts[i][0], pts[i][1]]);
      if (i === 0 || i === pts.length - 1 || acc >= 200) { samples.push(L.latLng(pts[i][0], pts[i][1])); acc = 0; }
    }
    const step = Math.max(1, Math.ceil(samples.length / 40));
    const areas = new Set(), counties = new Set(), parcels = new Set();
    for (let i = 0; i < samples.length; i += step) {
      const pl = await placeAt(samples[i]);
      (pl.areas.length ? pl.areas : pl.parcelId ? [`Private parcel ${pl.parcelId}${pl.owner ? ` (${pl.owner})` : ''}`] : [])
        .forEach(a => areas.add(a));
      if (pl.county) counties.add(pl.county);
      if (pl.parcelId) parcels.add(pl.parcelId);
    }
    const weather = await weatherAt(L.latLng(pts[0][0], pts[0][1]), t.start);
    t.details = {
      areas: [...areas].slice(0, 12), counties: [...counties], parcels: parcels.size,
      weather: weather || (t.details && t.details.weather) || null,
      filled: navigator.onLine ? Date.now() : null, // offline: try again (for weather) next time
    };
    await put('tracks', t);
    return t;
  }

  /** Marks made during a track (by link, or by time and place for older/imported tracks). */
  function marksDuring(t) {
    const line = trackLines.get(t.id);
    const b = line ? line.getBounds().pad(0.1) : null;
    return markers.filter(m => m.trackId === t.id ||
      (!m.trackId && m.time >= t.start && m.time <= (t.end || t.start) && (!b || b.contains([m.lat, m.lng]))));
  }
  /** "3 roosters · 2 hens · 1 harvested" style tally (uses bird counts). */
  function birdTally(list) {
    const n = (type) => list.filter(m => m.type === type).reduce((s, m) => s + (m.count || 1), 0);
    const parts = [];
    const add = (v, one, many) => { if (v) parts.push(`${v} ${v === 1 ? one : many}`); };
    add(n('rooster'), 'rooster', 'roosters'); add(n('hen'), 'hen', 'hens');
    add(list.filter(m => m.type === 'covey').length, 'covey', 'coveys');
    add(n('grouse'), 'grouse/chicken', 'grouse/chickens'); add(n('harvest'), 'bird taken', 'birds taken');
    return parts.join(' · ');
  }

  function showTrack(id) {
    const t = tracks.find(x => x.id === id);
    if (!t) return;
    const d = t.details || {};
    const ms = (t.end || t.start) - t.start;
    const mph = ms > 60000 ? (t.distance / 1609.344) / (ms / 3600000) : 0;
    const during = marksDuring(t);
    clearHighlight();
    showSheet(`<div class="card" style="--c:#d63af9">
      <div class="kind">Recorded hunt</div>
      <h4>${esc(t.name)}</h4>
      ${dl([
        ['Started', esc(when(t.start))],
        ['Ended', t.end ? esc(new Date(t.end).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })) : ''],
        ['Distance', miles(t.distance)],
        ['Time', duration(ms)],
        ['Avg pace', mph ? `${mph.toFixed(1)} mph` : ''],
        ['Weather', esc(weatherText(d.weather))],
        ['Birds', esc(birdTally(during)) || (during.length ? '' : 'No birds marked')],
        ['Marks', during.length ? String(during.length) : ''],
        ['Counties', esc((d.counties || []).join(', '))],
      ])}
      ${d.areas && d.areas.length ? `<div class="crop-title small">Ground covered</div>
        <ul class="area-list">${d.areas.map(a => `<li>${esc(a)}</li>`).join('')}</ul>` : ''}
      ${!d.filled ? `<div class="fine" id="tr-fill-row">${navigator.onLine ? 'Looking up areas and weather…' : 'Areas and weather fill in when you have a signal.'}</div>` : ''}
      <div class="btn-row">
        <button class="btn small secondary" id="tr-view">Zoom to track</button>
        <button class="btn small secondary" id="tr-rename">Rename</button>
        <button class="btn small danger" id="tr-del">Delete</button>
      </div></div>`);
    if (!d.filled && navigator.onLine && !enrichTried.has(t.id)) {
      enrichTried.add(t.id);
      enrichTrack(t).then(() => { if (!$('sheet').hidden && $('tr-view')) showTrack(t.id); }).catch(() => {});
    }
    $('tr-view').onclick = () => viewTrack(t);
    $('tr-rename').onclick = async () => { await renameTrack(t); showTrack(t.id); };
    $('tr-del').onclick = () => deleteTrack(t);
  }

  // ---------------- Landowner notes (per parcel) ----------------
  const STATUS = {
    none:  { label: 'Not asked yet',      color: '#888888', dash: '6 4' },
    asked: { label: 'Asked, waiting',     color: '#e0a800', dash: '6 4' },
    yes:   { label: 'Permission granted', color: '#2e8b3a', dash: null },
    no:    { label: 'Permission denied',  color: '#d0021b', dash: null },
  };
  const owners = new Map();      // parcel key -> notes record
  const ownerLayers = new Map(); // parcel key -> outline on the map
  const parcelKey = (p) => p.State_PID || `${p.County_ID}-${p.Parcel_ID}`;

  function drawOwner(o) {
    if (ownerLayers.has(o.key)) { layer.removeLayer(ownerLayers.get(o.key)); ownerLayers.delete(o.key); }
    if (!o.geometry) return;
    const s = STATUS[o.status] || STATUS.none;
    const g = L.geoJSON({ type: 'Feature', geometry: o.geometry }, {
      pane: 'hunt', interactive: false,
      style: { color: s.color, weight: 3, dashArray: s.dash, fillColor: s.color, fillOpacity: 0.12 },
    });
    g.addTo(layer);
    ownerLayers.set(o.key, g);
  }

  function editOwner(feature, done) {
    const p = feature.properties;
    const key = parcelKey(p);
    const o = owners.get(key) || { key, status: 'none', name: '', phone: '', notes: '' };
    showSheet(`<div class="card" style="--c:#555">
      <div class="kind">Landowner notes · Parcel ${esc(p.Parcel_ID || p.State_PID)}</div>
      <label class="field">Owner name<input id="ow-name" class="text" value="${esc(o.name)}" maxlength="80"></label>
      <label class="field">Phone<input id="ow-phone" class="text" type="tel" value="${esc(o.phone)}" maxlength="30"></label>
      <label class="field">Permission<select id="ow-status" class="text">
        ${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === o.status ? 'selected' : ''}>${s.label}</option>`).join('')}
      </select></label>
      <label class="field">Notes<textarea id="ow-notes" class="text area" placeholder="Rules, gate, where to park, when you asked…">${esc(o.notes)}</textarea></label>
      <div class="btn-row">
        <button class="btn small" id="ow-save">Save</button>
        <button class="btn small secondary" id="ow-cancel">Cancel</button>
        ${owners.has(key) ? '<button class="btn small danger" id="ow-del">Delete notes</button>' : ''}
      </div></div>`);
    $('ow-save').onclick = async () => {
      const rec = Object.assign({}, o, {
        name: $('ow-name').value.trim(), phone: $('ow-phone').value.trim(),
        status: $('ow-status').value, notes: $('ow-notes').value.trim(),
        parcelId: p.Parcel_ID || p.State_PID, county: countyFromFips(p.County_ID),
        geometry: feature.geometry, updated: Date.now(),
      });
      await put('owners', rec);
      owners.set(key, rec);
      if (!settings.hunt) setVisible(true);
      drawOwner(rec);
      toast('Landowner notes saved');
      done();
    };
    $('ow-cancel').onclick = done;
    if ($('ow-del')) $('ow-del').onclick = async () => {
      if (!confirm('Delete your notes for this parcel?')) return;
      await del('owners', key);
      owners.delete(key);
      if (ownerLayers.has(key)) { layer.removeLayer(ownerLayers.get(key)); ownerLayers.delete(key); }
      toast('Notes deleted');
      done();
    };
  }

  // ---------------- Panel ----------------
  function render() {
    const { gps } = markPosition();
    if ($('hval-mark')) $('hval-mark').textContent = gps ? 'At your GPS spot' : 'At map center';
    $('mark-where').textContent = gps
      ? 'Marks go at your GPS location.'
      : 'Marks go at the center of the map. Turn on location (◎) to mark where you stand. You can also long-press the map to mark any spot.';

    const ul = $('track-list');
    const list = [...tracks].sort((a, b) => b.start - a.start);
    ul.innerHTML = list.length ? '' : '<li class="fine">No tracks yet.</li>';
    for (const t of list) {
      const li = document.createElement('li');
      const tally = birdTally(marksDuring(t));
      li.innerHTML = `<div><b>${esc(t.name)}</b><small>${esc(trackStats(t))}${tally ? `<br>${esc(tally)}` : ''}</small></div>
        <button class="btn small secondary" data-act="view">View</button>
        <button class="btn small secondary" data-act="ren" aria-label="Rename">✎</button>
        <button class="btn small danger" data-act="del" aria-label="Delete">✕</button>`;
      li.querySelector('[data-act=view]').onclick = () => { $('hunt-panel').hidden = true; viewTrack(t); };
      li.querySelector('[data-act=ren]').onclick = () => renameTrack(t);
      li.querySelector('[data-act=del]').onclick = () => deleteTrack(t);
      ul.appendChild(li);
    }

    const counts = {};
    for (const m of markers) counts[m.type] = (counts[m.type] || 0) + 1;
    $('marker-summary').innerHTML = markers.length
      ? Object.entries(counts).map(([k, n]) => `<span class="emo-inline">${glyph(k)}</span> ${n}`).join(' &nbsp; ')
      : 'No marks yet.';

    // Season summary: Nebraska upland seasons run fall to winter, so a season starts Sept 1.
    const now = new Date();
    const seasonYear = now.getMonth() >= 8 ? now.getFullYear() : now.getFullYear() - 1;
    const seasonStart = new Date(seasonYear, 8, 1).getTime();
    const sTracks = tracks.filter(t => t.start >= seasonStart);
    const sMarks = markers.filter(m => m.time >= seasonStart);
    const sum = (type) => sMarks.filter(m => m.type === type).reduce((s, m) => s + (m.count || 1), 0);
    const hours = sTracks.reduce((s, t) => s + ((t.end || t.start) - t.start), 0) / 3600000;
    const days = new Set(sTracks.map(t => new Date(t.start).toDateString())).size;
    const stat = (v, label) => `<div class="season-stat"><b>${v}</b><span>${label}</span></div>`;
    if ($('season-years')) $('season-years').textContent = `${seasonYear}–${String(seasonYear + 1).slice(2)} season (from Sept 1)`;
    $('season-summary').innerHTML =
      stat(days, days === 1 ? 'day out' : 'days out') +
      stat((sTracks.reduce((s, t) => s + t.distance, 0) / 1609.344).toFixed(1), 'miles walked') +
      stat(hours.toFixed(1), 'hours') +
      stat(sum('rooster'), 'roosters') +
      stat(sum('hen'), 'hens') +
      stat(sMarks.filter(m => m.type === 'covey').length, 'coveys') +
      stat(sum('grouse'), 'grouse / chickens') +
      stat(sum('harvest'), 'birds taken') +
      stat(hours >= 0.25 ? (sTracks.flatMap(marksDuring).filter(m => m.type === 'rooster')
        .reduce((s, m) => s + (m.count || 1), 0) / hours).toFixed(1) : '—', 'roosters / hour hunted');

    const hv = (k, t) => { if ($('hval-' + k)) $('hval-' + k).textContent = t; };
    hv('season', `${days} day${days === 1 ? '' : 's'} · ${sum('rooster')} rooster${sum('rooster') === 1 ? '' : 's'}`);
    hv('tracks', tracks.length ? `${tracks.length} hunt${tracks.length === 1 ? '' : 's'}` : 'None yet');
    hv('marks', markers.length ? `${markers.length} mark${markers.length === 1 ? '' : 's'}` : 'None yet');
    hv('backup', 'GPX');

    // Recent marks with their details; tap one to go to it.
    const recent = [...markers].sort((a, b) => b.time - a.time).slice(0, 12);
    const rl = $('recent-marks');
    rl.innerHTML = '';
    for (const m of recent) {
      const d = m.details || {};
      const li = document.createElement('li');
      li.className = 'recent-mark';
      li.innerHTML = `<span class="emo-inline">${glyph(m.type)}</span>
        <div><b>${esc(typeOf(m.type).label)}${m.count > 1 ? ` × ${m.count}` : ''}</b>
          <small>${esc(when(m.time))}${d.place ? ` · ${esc(d.place)}` : d.county ? ` · ${esc(d.county)} Co.` : ''}</small></div>`;
      li.onclick = () => {
        $('hunt-panel').hidden = true;
        if (!settings.hunt) setVisible(true);
        map.setView([m.lat, m.lng], Math.max(map.getZoom(), 15));
        showMarker(m.id);
      };
      rl.appendChild(li);
    }
    const perm = [...owners.values()].filter(o => o.status === 'yes').length;
    $('owner-summary').textContent = owners.size
      ? `Landowner notes on ${owners.size} parcel${owners.size === 1 ? '' : 's'} (${perm} with permission).`
      : 'No landowner notes yet. Tap a parcel and choose "Owner notes".';
    $('marks-show').disabled = !markers.length && !tracks.length && !owners.size;
    updateRecUI();
  }

  // ---------------- GPX export / import ----------------
  function toGpx() {
    const iso = (t) => new Date(t).toISOString();
    let out = '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<gpx version="1.1" creator="Nebraska Upland Hunter" xmlns="http://www.topografix.com/GPX/1/1">\n';
    const NS = 'xmlns:upland="https://bficenec8.github.io/nebraska-upland-map"';
    for (const m of markers) {
      const d = m.details || {};
      // Readable summary for other apps; full record in <extensions> for re-import here.
      const desc = [m.count > 1 ? `${COUNTED[m.type] || 'Count'}: ${m.count}` : '', m.note, d.place, weatherText(d.weather),
        d.habitat ? `Habitat: ${d.habitat}` : '', d.crop ? `Crop: ${d.crop}` : ''].filter(Boolean).join(' · ');
      out += `  <wpt lat="${m.lat.toFixed(6)}" lon="${m.lng.toFixed(6)}"><time>${iso(m.time)}</time><name>${esc(typeOf(m.type).label)}</name>` +
        `${desc ? `<desc>${esc(desc)}</desc>` : ''}<type>${esc(m.type)}</type>` +
        `<extensions><upland:mark ${NS}>${esc(JSON.stringify(m))}</upland:mark></extensions></wpt>\n`;
    }
    // Landowner notes: a waypoint at the parcel center, with the full record
    // (including the parcel outline) tucked in <extensions> for re-import.
    for (const o of owners.values()) {
      const c = o.geometry ? L.geoJSON(o.geometry).getBounds().getCenter() : null;
      if (!c) continue;
      const summary = [STATUS[o.status] ? STATUS[o.status].label : '', o.phone, o.notes, `Parcel ${o.parcelId || ''} (${o.county || ''} Co.)`]
        .filter(Boolean).join(' · ');
      out += `  <wpt lat="${c.lat.toFixed(6)}" lon="${c.lng.toFixed(6)}"><time>${iso(o.updated || Date.now())}</time>` +
        `<name>${esc(o.name || 'Landowner')}</name><desc>${esc(summary)}</desc><type>landowner</type>` +
        `<extensions><upland:owner xmlns:upland="https://bficenec8.github.io/nebraska-upland-map">${esc(JSON.stringify(o))}</upland:owner></extensions></wpt>\n`;
    }
    for (const t of tracks) {
      const info = { id: t.id, name: t.name, start: t.start, end: t.end, distance: t.distance, details: t.details || null };
      out += `  <trk><name>${esc(t.name)}</name><extensions><upland:track ${NS}>${esc(JSON.stringify(info))}</upland:track></extensions><trkseg>\n`;
      for (const p of t.points) out += `    <trkpt lat="${p[0]}" lon="${p[1]}"><time>${iso(p[2])}</time></trkpt>\n`;
      out += '  </trkseg></trk>\n';
    }
    return out + '</gpx>\n';
  }

  function exportGpx() {
    if (!markers.length && !tracks.length && !owners.size) { toast('Nothing to export yet'); return; }
    const blob = new Blob([toGpx()], { type: 'application/gpx+xml' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `upland-hunt-log-${new Date().toISOString().slice(0, 10)}.gpx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  const childText = (el, tag) => {
    const c = el.getElementsByTagName(tag)[0];
    return c ? c.textContent.trim() : '';
  };

  async function importGpx(file) {
    const doc = new DOMParser().parseFromString(await file.text(), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length || !doc.getElementsByTagName('gpx').length) {
      toast('That file is not a GPX file'); return;
    }
    const seenMarks = new Set(markers.map(m => `${m.lat.toFixed(5)},${m.lng.toFixed(5)},${m.time}`));
    let nm = 0, nt = 0, no = 0;
    for (const w of doc.getElementsByTagName('wpt')) {
      const lat = parseFloat(w.getAttribute('lat')), lng = parseFloat(w.getAttribute('lon'));
      if (!isFinite(lat) || !isFinite(lng)) continue;
      if (childText(w, 'type') === 'landowner') {
        let o = null;
        try { o = JSON.parse(childText(w, 'upland:owner')); } catch (e) { /* not ours */ }
        if (o && o.key && STATUS[o.status] !== undefined) {
          const existing = owners.get(o.key);
          if (!existing || (o.updated || 0) > (existing.updated || 0)) {
            await put('owners', o);
            owners.set(o.key, o);
            drawOwner(o);
            no++;
          }
          continue;
        }
      }
      const time = Date.parse(childText(w, 'time')) || Date.now();
      if (seenMarks.has(`${lat.toFixed(5)},${lng.toFixed(5)},${time}`)) continue;
      const typeText = childText(w, 'type');
      const type = TYPES[typeText] ? typeText : 'note';
      const name = childText(w, 'name');
      let m;
      let saved = null;
      try { saved = JSON.parse(childText(w, 'upland:mark') || 'null'); } catch (e) { /* plain GPX */ }
      if (saved && saved.type) {
        // Our own export: restore the full record (count, details, notes, hunt link).
        m = Object.assign({}, saved, { id: newId('m'), lat, lng, time, type });
      } else {
        const note = childText(w, 'desc') || (type === 'note' ? name : '');
        m = { id: newId('m'), type, lat, lng, time, note };
      }
      await put('markers', m);
      markers.push(m);
      drawMarker(m);
      nm++;
    }
    for (const trk of doc.getElementsByTagName('trk')) {
      const pts = [...trk.getElementsByTagName('trkpt')]
        .map(p => [parseFloat(p.getAttribute('lat')), parseFloat(p.getAttribute('lon')), Date.parse(childText(p, 'time')) || 0])
        .filter(p => isFinite(p[0]) && isFinite(p[1]));
      if (pts.length < 2) continue;
      const name = (childText(trk, 'name') || 'Imported track').slice(0, 60);
      if (tracks.some(t => t.name === name && t.points.length === pts.length)) continue;
      let distance = 0;
      for (let i = 1; i < pts.length; i++) distance += map.distance([pts[i - 1][0], pts[i - 1][1]], [pts[i][0], pts[i][1]]);
      const start = pts[0][2] || Date.now();
      let info = null;
      try { info = JSON.parse(childText(trk, 'upland:track') || 'null'); } catch (e) { /* plain GPX */ }
      const t = { id: (info && info.id) || newId('t'), name, start, end: pts[pts.length - 1][2] || start, points: pts, distance, recording: false };
      if (info && info.details) t.details = info.details;
      if (info && info.end) t.end = info.end;
      await put('tracks', t);
      tracks.push(t);
      drawTrack(t);
      nt++;
    }
    if (!settings.hunt) setVisible(true);
    render();
    toast(`Imported ${nm} mark${nm === 1 ? '' : 's'}, ${nt} track${nt === 1 ? '' : 's'}` +
      ` and ${no} landowner note${no === 1 ? '' : 's'}`, 4000);
  }

  // ---------------- Wire up UI ----------------
  if (!settings.huntOpen) settings.huntOpen = { track: true, mark: true };
  document.querySelectorAll('details.hunt-group').forEach(d => {
    d.open = !!settings.huntOpen[d.dataset.hgroup];
    d.addEventListener('toggle', () => { settings.huntOpen[d.dataset.hgroup] = d.open; save(); });
  });
  const openGroup = (k) => { const d = document.querySelector(`details.hunt-group[data-hgroup="${k}"]`); if (d) d.open = true; };
  $('hunt-type-grid').innerHTML = typeGrid('mark');
  $('hunt-type-grid').querySelectorAll('[data-mark]').forEach(b => { b.onclick = () => markHere(b.dataset.mark); });
  $('rec-start').onclick = startTrack;
  $('rec-stop').onclick = stopTrack;
  $('rec-pill').onclick = () => { $('hunt-panel').hidden = false; openGroup('track'); render(); };
  $('marks-show').onclick = () => {
    if (!settings.hunt) setVisible(true);
    if (layer.getLayers().length) map.fitBounds(layer.getBounds(), { padding: [40, 40], maxZoom: 16 });
    $('hunt-panel').hidden = true;
  };
  $('gpx-export').onclick = exportGpx;
  $('gpx-import').onclick = () => $('gpx-file').click();
  $('gpx-file').onchange = async (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (file) {
      try { await importGpx(file); } catch (err) { toast('Could not import: ' + (err.message || err)); }
    }
  };
  $('hunt-on').checked = settings.hunt;
  $('hunt-on').onchange = (e) => setVisible(e.target.checked);

  // ---------------- Startup ----------------
  (async function load() {
    try {
      markers = await getAll('markers');
      const all = await getAll('tracks');
      tracks = all.filter(t => !t.recording);
      markers.forEach(drawMarker);
      tracks.forEach(drawTrack);
      for (const o of await getAll('owners')) { owners.set(o.key, o); drawOwner(o); }
      // A track that was recording when the app closed: keep going.
      const unfinished = all.find(t => t.recording);
      if (unfinished) {
        rec = unfinished;
        beginRecording();
        toast('Still recording your track', 4000);
      }
    } catch (e) {
      console.warn('Hunt log unavailable', e);
    }
    setVisible(settings.hunt);
    updateRecUI();
  })();

  return {
    render, isRecording: () => !!rec, TYPES, STATUS,
    parcelKey, ownerFor: (p) => owners.get(parcelKey(p)) || null, editOwner,
  };
})();
