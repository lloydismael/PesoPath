/* Peso Express — original illustrations and line icons. */
const ExpressArt = (() => {
  const icons = {

   home:'<path d="M3 10 12 3l9 7v10h-6v-7H9v7H3Z"/>',
      activity:'<path d="M5 3h14v18l-3.5-2-3.5 2-3.5-2L5 21zM9 8h6M9 12h4"/>',
      budget:'<path d="M10 3a9 9 0 1 0 11 11H10zM14 2v8h8a9 9 0 0 0-8-8z"/>',
      more:'<path d="M3 3h7v7H3zm11 0h7v7h-7zM3 14h7v7H3zm11 0h7v7h-7z"/>',
   eye:'<path d="M2 12c5-10 15-10 20 0-5 10-15 10-20 0Z"/><circle cx="12" cy="12" r="3"/>',
      closed:'<path d="M3 3l18 18M3 8l-1 4q6 10 15 6M7 6q9-4 15 6l-2 3M9 10q-1 5 5 5"/>',
      plus:'<path d="M12 4v16M4 12h16"/>',
      food:'<path d="M3 11h18a9 9 0 0 1-18 0ZM8 20h8M9 8l7-6M14 8l7-5"/>',
      transport:'<rect x="4" y="3" width="16" height="16" rx="4"/><path d="M4 12h16M4 7h16M8 15.5h.5m7 0h.5M7 19v2m10-2v2"/>',
      bills:'<path d="m14 2-11 12h8l-1 8 11-13h-8z"/>',
      shopping:'<path d="M5 8h14l2 13H3zM9 10V6a3 3 0 0 1 6 0v4"/>',
      calendar:'<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 14h3"/>',
   prev:'<path d="m15 5-7 7 7 7"/>',
      right:'<path d="m9 5 7 7-7 7"/>',
      down:'<path d="m6 9 6 6 6-6"/>',
      back:'<path d="m11 5-7 7 7 7M4 12h16"/>',
      reset:'<path d="M3 11a9 9 0 1 1 2 7M3 4v7h7"/>',
      train:'<rect x="5" y="2" width="14" height="16" rx="4"/><path d="M5 11h14M9 14.5h.2m5.6 0h.2M8 18l-3 4m11-4 3 4M7 20h10"/>'
  };
  const paths = {
      wallets:'M20 9V6H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h15v-5M3 8V6q0-2 2-2l12-2v4m5 5h-6a2 2 0 0 0 0 4h6z',
      payments:'M3 6h18v13H3zM3 10h18M7 15h3m5 0h2',
      bank:'m2 9 10-6 10 6H2zm2 11h16M6 12v5m6-5v5m6-5v5',
      cash:'M2 5h20v14H2zM5 12h1m12 0h1M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
      phone:'M7 2h10q2 0 2 2v16q0 2-2 2H7q-2 0-2-2V4q0-2 2-2m3 4h4m-3 12h2',
      transfer:'M3 7h18l-4-4M21 17H3l4 4',
      income:'M19 5 5 19M5 8v11h11',
      expense:'M5 19 19 5M8 5h11v11',
      debts:'M3 5h18v14H3zM3 9h18M7 15h4',
      installments:'m3 7 9-5 9 5v10l-9 5-9-5zm0 0 9 5 9-5m-9 5v10M8 5l9 5',
      reports:'M3 3v18h18M7 16v-4m6 4V5m6 11V9',
      goals:'M5 22V3c6-4 9 4 15 0v11c-6 4-9-4-15 0',
      settings:'M3 6h5m4 0h9M3 12h11m4 0h3M3 18h3m4 0h11M12 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m6 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0m-8 6a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
      backup:'M12 3v12m-5-5 5 5 5-5M3 15v6h18v-6',
      moon:'M21 14A9 9 0 0 1 10 3a9 9 0 1 0 11 11Z',
      lock:'M5 10h14v11H5zm3 0V7a4 4 0 0 1 8 0v3m-4 5v2',
      check:'m4 12 5 5L20 6',
      edit:'m4 16 13-13 4 4L8 20l-5 1zm10-10 4 4',
      trash:'M3 6h18M9 6V3h6v3M5 6l1 15h12l1-15M10 10v7m4-7v7',
      upload:'M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5',
      download:'M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5',
      guide:'M12 21a9 9 0 1 0 0-18 9 9 0 1 0 0 18Zm4-13-3 6-5 2 3-6z',
      heart:'M12 21 4 13C-3 5 7 0 12 7c5-7 15-2 8 6z',
      tag:'M3 3h9l10 10-9 9L3 12zm5 5h.1'};
  for (const [key, path] of Object.entries(paths)) icons[key] = `<path d="${path}"/>`;

  const art = {
   wallets:`<g transform="rotate(-14 80 68)"><rect x="31" y="26" width="98" height="71" rx="10" fill="#e76832"/><path d="M31 42h98v13H31z" fill="#ffdb99"/></g><g transform="rotate(10 85 84)"><rect x="16" y="57" width="105" height="67" rx="10" fill="#99d5b4"/><path d="M26 89q28-33 53 0t46-8v32H25" fill="#4f9a78"/><path d="M26 90h96M26 96h96" stroke="#164f45" stroke-width="3"/><circle cx="96" cy="73" r="8" fill="#fff2bc"/></g>`,
   payments:`<path d="M35 36h53v75H35z" fill="#8ac4a2"/><path d="M22 40 62 8l40 32z" fill="#ed7538"/><path d="M28 40h68M42 83h39" stroke="#ffdb95" stroke-width="5"/><circle cx="62" cy="61" r="16" fill="#fff3c8"/><path d="M62 50v11l9 5" stroke="#145348" stroke-width="3" fill="none"/><path d="M8 78h33l11 22H8zm77-20h35v42H85z" fill="#589979"/><path d="M0 91h120m-120 7h120" stroke="#b2dfbd" stroke-width="3"/>`,
   goals:`<circle cx="91" cy="52" r="26" fill="#ffcb74"/><path d="M0 100 54 47l17 18 23-8 26 15v28" fill="#7ccb9b"/><path d="M22 100 54 47l17 18 23-8-28 43" fill="#499273"/><path d="M54 47V11" stroke="#fffadd" stroke-width="3"/><path d="M55 11h31l-8 10 8 9H55" fill="#fb793b"/><path d="M95 100Q58 90 72 81T54 47" fill="none" stroke="#ffe1a8" stroke-width="4"/>`,
   reports:`<circle cx="86" cy="50" r="25" fill="#f8bb67"/><path d="M10 100V70h16v30m5 0V53h18v47m6 0V66h21v34m5 0V38h16v62m5 0V60h18v40" fill="#67aa87"/><path d="M3 89 37 66l25 9 42-46" fill="none" stroke="#ffedc5" stroke-width="4"/><path d="M94 29h10v10" stroke="#ffedc5" stroke-width="4" fill="none"/>`
  };

  const icon = (key) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${icons[key]}</svg>`;
  const illustration = (key) => `<svg class="pass-art" viewBox="0 0 120 100" aria-hidden="true">${art[key]}</svg>`;
  const landscape = (x) => `
    <svg class="scene" viewBox="0 0 400 188" preserveAspectRatio="none" aria-hidden="true">
     <defs>
      <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#d9f4e6"/><stop offset=".54" stop-color="#ffedbd"/><stop offset="1" stop-color="#ffbd83"/></linearGradient>
      <linearGradient id="sun" x2="0" y2="1"><stop stop-color="#ffca62"/><stop offset="1" stop-color="#ff8d47"/></linearGradient>
      <pattern id="windows" width="8" height="9" patternUnits="userSpaceOnUse"><path stroke="#b8d9b2" stroke-width="3" d="M1 4h4"/></pattern>
      <g id="palm"><path d="M0 0Q1-39-12-68Q4-46 6 0Z"/><path d="M-12-66q-13-18-34-7 20-2 31 10-24-7-29 19 11-14 30-18-13 12-9 25 3-16 14-24 17-1 29 13-7-20-26-19 19-12 29-5-15-16-32 1 3-15 9-19-12 2-12 22z"/></g>
      <g id="car"><rect width="88" height="34" rx="4" fill="#fffae5"/><path d="M0 5q0-5 5-5h78q5 0 5 5zM0 22h88v11H0z" fill="#ed5a25"/><path d="M0 29h88" stroke="#fa9c48" stroke-width="2"/><g fill="#13443f"><rect x="6" y="8" width="15" height="25" rx="2"/><rect x="26" y="8" width="16" height="11" rx="2"/><rect x="46" y="8" width="16" height="11" rx="2"/><rect x="66" y="8" width="16" height="11" rx="2"/></g><path d="M13.5 9v23" stroke="#ffe5ba"/><path d="M28 18l8-9h4l-8 9zm20 0 8-9h3l-8 9zm20 0 8-9h4l-8 9z" fill="#59978b"/><path d="M0 35h92" stroke="#0b342e" stroke-width="4"/><circle cx="12" cy="38" r="4"/><circle cx="76" cy="38" r="4"/><path d="M27-1h35" stroke="#365d52" stroke-width="3"/></g>
     </defs>
     <path fill="url(#sky)" d="M0 0h400v188H0z"/><circle cx="295" cy="67" r="57" fill="#ffdf9c" opacity=".45"/><circle cx="295" cy="67" r="45" fill="url(#sun)"/>
     <path d="M8 42q12-13 32-12 19-24 44-9 18-6 35 11 20-1 30 10zM292 53q9-10 24-8 14-19 35-10 16-6 29 9 13-1 22 9zM201 75q12-11 30-8 11-9 21 2h30l13 6z" fill="#fffbee"/>
     <path d="M175 23q6-1 9 5 3-7 10-9m10 17q5-2 8 2 1-5 7-7m-65 4q4-1 7 3 1-5 6-6" fill="none" stroke="#427867" stroke-width="1.7" stroke-linecap="round"/>
     <path d="M0 81 46 58 83 76 138 52 192 85 224 69 248 76 315 57 344 71 400 48V143H0" fill="#a5ceac"/>
     <path d="M0 124V69h29v25h16V82h21V61h20v36h38V58h24v25h12V69h21v33h25V79h22v19h44V85h15V65h20v22h34V60h29V44h20v57h10v30z" fill="#79b79c"/>
     <path d="M92 112V55h8V41h7V29l5-10 5 10v12h7v14h9v57zM230 105V53h8v-7h21v59M309 115V73h9v-8h17v50" fill="#488e78"/><path d="M99 61h28m-28 7h28m-28 7h28m-28 7h28" stroke="#b6d9ae" stroke-width="3"/><path d="M234 57h20v37h-20zM343 66h21v25h-21zM66 66h16v35H66z" fill="url(#windows)"/>
     <path d="M0 91q32-22 65 9 22-12 42 5h48q24-14 47-2 14-12 26-6 34-16 69 8 28-29 53-14 18-18 50-15v112H0Z" fill="#2b8067"/>
     <g stroke="#204f43" fill="none"><path d="M35 140V17h56M35 18l24 18M365 140V17h-53m53 1-22 18" stroke-width="3"/><path d="M-5 24 Q84 60 174 46T405 22M-5 32Q84 68 174 53T405 30" stroke-width="1.25"/><path d="M70 43v8m68-1v8m134-26v8m54-14v8"/></g>
     <g class="train" transform="translate(${x} 90)" fill="#122e2b">
      <use href="#car"/><use href="#car" x="92"/><use href="#car" x="184"/>
      <path d="M268 0h13q7 0 12 9l8 17q3 10-7 10h-26z" fill="#ed5a25"/><path d="M276 5h13l8 16h-21z" fill="#123f38"/><path d="M277 26h21" stroke="#ffefb1" stroke-width="4"/><path d="M206 0l15-16-24-10h32" stroke="#183f39" stroke-width="2.5" fill="none"/>
     </g>
     <path d="M0 132h400v56H0z" fill="#86c7a4"/><path d="M0 148h400v3H0zm79 9h51v2H79zm148 5h105v3H227zm33-8h43v2h-43z" fill="#efda95"/>
     <path fill="#184737" d="M0 132h400v13H0zm34 12h42l-10 10v34H44v-34zm142 0h42l-10 10v34h-22v-34zm142 0h42l-10 10v34h-22v-34z"/><path d="M0 134h400" stroke="#f8ce80" stroke-width="2"/><path d="M0 141h400" stroke="#0d342c" stroke-width="4"/>
     <path d="M0 152q26 0 43 17 27-18 54 6 29-12 49 2 40-10 65 4 25-17 55-5 27-17 46-8 37-32 88-14v34H0z" fill="#368361"/>
     <g fill="#104937"><use href="#palm" transform="translate(383 177) scale(.84)"/><use href="#palm" transform="translate(11 177) scale(-.69 .69)"/><path d="M0 155q25-9 46 20 22-14 53 5 31-11 64 2 25-7 51 0 26-12 69 0 19-20 52-5 26-21 65-18v29H0Z"/></g>
    </svg>`;
  return { icon, illustration, landscape };
})();
