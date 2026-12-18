// Original coronal teaching plate. Labels and geometry are separate SVG elements.
export function kidneyRequest(s: string) {
  return /^(?:(?:please |draw |show |me |the |a |human |gross |labelled |labeled |normal |internal |coronal section of |cross section of |anatomy of )*)(?:kidneys?|renal)(?: anatomy| cross section| structure| diagram| cutaway| coronal(?: section| view| cut)?)?[.!?]*$/i.test(
    s.trim().replace(/[-·:–—\s]+/g, " "),
  );
}
export function kidneyPlate() {
  const pyramid = (x: number, y: number, angle: number, len: number) =>
    '<g transform="translate(' +
    x +
    " " +
    y +
    ") rotate(" +
    angle +
    ") scale(" +
    len / 100 +
    ' 1)"><path d="M0 -35 Q-19 0 0 35 Q40 33 97 5 Q107 0 97 -5 Q40 -33 0 -35Z" fill="url(#med)" stroke="#a94745" stroke-width="2"/>' +
    [-24, -16, -8, 0, 8, 16, 24]
      .map(
        (i) =>
          '<path d="M3 ' +
          i +
          " Q48 " +
          i * 0.8 +
          " 92 " +
          i * 0.12 +
          '" fill="none" stroke="#fff1c8" stroke-opacity=".55" stroke-width="2"/>',
      )
      .join("") +
    "</g>";
  const label = (name: string, x: number, y: number, a: number, b: number) =>
    '<path d="M' +
    x +
    " " +
    y +
    " H" +
    (x < 500 ? 230 : 752) +
    " L" +
    a +
    " " +
    b +
    '" fill="none" stroke="#354353" stroke-width="1.6"/><circle cx="' +
    a +
    '" cy="' +
    b +
    '" r="4" fill="#273848"/><text x="' +
    (x < 500 ? x - 9 : x + 9) +
    '" y="' +
    (y + 6) +
    '" text-anchor="' +
    (x < 500 ? "end" : "start") +
    '" font-size="19" fill="#203349">' +
    name +
    "</text>";
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 710" width="1000" height="710" font-family="Arial"><defs><linearGradient id="med"><stop stop-color="#9b343d"/><stop offset="1" stop-color="#df7960"/></linearGradient><radialGradient id="cx"><stop stop-color="#ffdfb5"/><stop offset="1" stop-color="#e78976"/></radialGradient></defs><rect width="1000" height="710" fill="#fff"/><text x="38" y="44" font-size="25" font-weight="bold" fill="#18364b">Kidney · coronal section</text>' +
    '<path d="M614 286 C694 275 672 108 542 81 C403 51 282 154 266 338 C245 526 348 661 487 646 C627 635 672 503 601 457 C537 417 518 333 614 286Z" fill="url(#cx)" stroke="#7e303a" stroke-width="8"/>' +
    '<path d="M604 259 C660 198 595 110 513 111 C377 112 301 231 300 370 C293 521 391 631 498 610 C586 594 628 517 572 478 Q530 447 523 393 Q501 315 604 259Z" fill="#ffe5bf" stroke="#c66658" stroke-width="3"/>' +
    '<path d="M581 233 Q495 198 450 262 Q372 332 426 433 Q438 509 525 524 L579 458 Q511 356 622 285Z" fill="#ffcf87"/>' +
    '<path d="M530 341 C593 290 618 317 731 290" stroke="#af2839" stroke-width="24" fill="none"/><path d="M538 364 C613 344 668 373 731 349" stroke="#2468aa" stroke-width="27" fill="none"/>' +
    '<path d="M480 289 Q517 328 567 338 C596 340 604 375 603 402 Q615 514 639 669 L612 669 Q582 525 570 429 Q550 405 487 443 Q518 387 457 358 Q509 343 480 289Z" fill="#f8c85c" stroke="#ae7021" stroke-width="3"/>' +
    [
      [536, 230, 520, 324],
      [474, 254, 520, 324],
      [427, 298, 489, 337],
      [413, 364, 495, 363],
      [430, 427, 502, 393],
      [474, 482, 523, 409],
      [541, 483, 523, 409],
    ]
      .map(
        ([a, b, c, d]) =>
          '<path d="M' +
          a +
          " " +
          b +
          " Q" +
          a +
          " " +
          d +
          " " +
          c +
          " " +
          d +
          '" fill="none" stroke="#b4792d" stroke-width="26" stroke-linecap="round"/><path d="M' +
          a +
          " " +
          b +
          " Q" +
          a +
          " " +
          d +
          " " +
          c +
          " " +
          d +
          '" fill="none" stroke="#ffda81" stroke-width="21" stroke-linecap="round"/>',
      )
      .join("") +
    pyramid(554, 145, 102, 87) +
    pyramid(446, 153, 74, 104) +
    pyramid(361, 232, 45, 93) +
    pyramid(323, 362, 1, 90) +
    pyramid(345, 473, -29, 96) +
    pyramid(418, 570, -58, 104) +
    pyramid(531, 565, -83, 83) +
    label("Renal capsule", 200, 118, 386, 109) +
    label("Cortex", 200, 191, 353, 177) +
    label("Renal pyramid", 200, 285, 392, 261) +
    label("Renal column", 200, 419, 362, 412) +
    label("Papilla", 200, 515, 426, 428) +
    label("Minor calyx", 200, 591, 477, 467) +
    label("Major calyx", 776, 169, 515, 322) +
    label("Renal artery", 776, 289, 701, 296) +
    label("Renal vein", 776, 354, 706, 355) +
    label("Renal pelvis", 776, 440, 560, 382) +
    label("Ureter", 776, 596, 615, 596) +
    '<text x="36" y="687" font-size="16" fill="#516274">Medulla · renal pyramids separated by cortical columns</text></svg>'
  );
}
