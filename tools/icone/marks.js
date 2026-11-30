// Segno del logo (la sola Z gialla, o il disegno in primo piano) su tela 512x512.
// Le icone vengono generate da make-icons.js.
module.exports = {
  // f: scelta per ZNoteKeeper 1.14.0, chiave girata (anello ovale a destra, ingegno a sinistra)
  f: '<path fill="#FFD500" d="M132 92H316L396 172V388Q396 420 364 420H148Q116 420 116 388V124Q116 92 148 92Z"/><path fill="#0A0C10" d="M316 92V140Q316 172 348 172H396Z" opacity=".45"/><path fill="#0A0C10" d="M180 170H332V214L240 328H334V372H176V328L268 214H180Z"/><path d="M334 271a20 27 0 1 0 40 0a20 27 0 1 0 -40 0ZM345 271a9 15 0 1 1 18 0a9 15 0 1 1 -18 0ZM150 267.0H336V275.0H150ZM150 274.0H159V295.0H150ZM168 274.0H177V289.0H168Z" fill="#0A0C10" fill-rule="evenodd" stroke="#FFD500" stroke-width="10" stroke-linejoin="round" paint-order="stroke"/>',
  // d/e: foglio con Z e chiave come barra centrale (sottile / marcata)
  d: '<path fill="#FFD500" d="M132 92H316L396 172V388Q396 420 364 420H148Q116 420 116 388V124Q116 92 148 92Z"/><path fill="#0A0C10" d="M316 92V140Q316 172 348 172H396Z" opacity=".45"/><path fill="#0A0C10" d="M180 170H332V214L240 328H334V372H176V328L268 214H180Z"/><path d="M134 271a24 24 0 1 0 48 0a24 24 0 1 0 -48 0ZM146 271a12 12 0 1 1 24 0a12 12 0 1 1 -24 0ZM180 266.0H360V276.0H180ZM320 275.0H330V290.0H320ZM338 275.0H348V296.0H338Z" fill="#0A0C10" fill-rule="evenodd" stroke="#FFD500" stroke-width="10" stroke-linejoin="round" paint-order="stroke"/>',
  e: '<path fill="#FFD500" d="M132 92H316L396 172V388Q396 420 364 420H148Q116 420 116 388V124Q116 92 148 92Z"/><path fill="#0A0C10" d="M316 92V140Q316 172 348 172H396Z" opacity=".45"/><path fill="#0A0C10" d="M180 170H332V214L240 328H334V372H176V328L268 214H180Z"/><path d="M126 271a30 30 0 1 0 60 0a30 30 0 1 0 -60 0ZM142 271a14 14 0 1 1 28 0a14 14 0 1 1 -28 0ZM184 263.0H364V279.0H184ZM318 278.0H330V295.0H318ZM338 278.0H350V303.0H338Z" fill="#0A0C10" fill-rule="evenodd" stroke="#FFD500" stroke-width="10" stroke-linejoin="round" paint-order="stroke"/>',
  a: '<path fill="#FFD500" d="M136 124H380V184L220 324H380V388H132V328L292 188H136Z"/>',
  b: '<path fill="#FFD500" d="M132 92H316L396 172V388Q396 420 364 420H148Q116 420 116 388V124Q116 92 148 92Z"/><path fill="#0A0C10" d="M316 92V140Q316 172 348 172H396Z" opacity=".45"/><path fill="#0A0C10" d="M180 170H332V214L240 328H334V372H176V328L268 214H180Z"/>',
  c: '<path fill="#FFD500" d="M128 116H384V190L238 320H384V396H128V322L274 192H128Z"/><circle cx="256" cy="244" r="19" fill="#0A0C10"/><path fill="#0A0C10" d="M248 252H264L270 284H242Z"/>',
  // sotto i 32 px: foglio con la sola Z; distintivo notifiche: sola Z
  small: 'b',
  badge: 'a',
};
