import { initialLook, palette, type Look } from './fitting/looks'
export const shot = (n: number) => '/art/DSC0' + n + '.webp'
function garment(
  id: string,
  en: string,
  name: string,
  main: number,
  detail: number,
  c: number,
  cut: Look['cut'],
  edge: string,
) {
  const shades: Record<string, string> = {
    pine: '#182e29',
    blue: '#a2bdce',
    mist: '#39393b',
    oat: '#c3af91',
    man: '#573b32',
    ivory: '#f3ecd8',
  }
  const look: Look = {
    ...initialLook,
    cut,
    name,
    color: shades[id] ?? palette[c][1],
    shape: id === 'camel' ? 'halfzip' : 'crewneck',
    knit: id === 'man' ? '条纹' : id === 'camel' ? '罗纹' : '平纹',
    photoId: main,
  }
  return { id, en, name, main, photo: shot(main), detail: shot(detail), look, edge }
}
// Contours in thousandths of the original photograph, clockwise from left shoulder.
export const shoots = [
  garment(
    'camel',
    'Camel',
    '浅驼半拉链羊绒衫',
    2757,
    2762,
    1,
    '中性',
    'M295 233 L444 129 Q446 195 516 247 Q575 197 596 130 L761 239 Q785 273 797 353 L846 537 721 584 699 531 700 680 726 858 Q699 907 516 888 L275 877 310 644 328 510 295 564 185 502 264 307Z',
  ),
  garment(
    'pine',
    'Pine',
    '松绿圆领羊绒衫',
    2844,
    2854,
    4,
    '女款',
    'M302 212 L410 160 C416 317 600 324 635 160 L742 216 Q774 249 843 578 L750 612 705 543 730 873 Q688 905 253 869 L305 545 254 595 170 544 Q265 236 302 212Z',
  ),
  garment(
    'ivory',
    'Ivory',
    '象牙白开领羊绒衫',
    2781,
    2786,
    0,
    '女款',
    'M299 215 L430 130 Q430 267 500 344 Q587 270 603 129 L750 223 835 533 743 574 703 514 708 862 Q630 907 263 863 L310 520 290 548 200 492Z',
  ),
  garment(
    'blue',
    'Sky',
    '雾蓝圆领羊绒衫',
    2819,
    2826,
    5,
    '中性',
    'M285 231 L399 162 C422 290 587 271 620 162 L740 233 838 544 722 590 706 528 685 905 252 870 305 531 285 587 184 528Z',
  ),
  garment(
    'man',
    'Cocoa',
    '咖色拼条羊绒衫',
    2769,
    2774,
    1,
    '男款',
    'M309 215 L459 117 Q460 157 521 229 Q571 191 591 120 L749 223 824 528 736 559 713 495 709 872 Q654 905 282 876 L323 494 307 547 209 481Z',
  ),
  garment(
    'mist',
    'Charcoal',
    '炭灰圆领羊绒衫',
    2830,
    2839,
    7,
    '中性',
    'M281 220 L412 149 C418 304 590 304 617 150 L750 233 835 518 739 562 706 518 713 860 675 896 270 870 315 509 280 551 181 499Z',
  ),
  garment(
    'oat',
    'Oat',
    '燕麦色三扣羊绒衫',
    2796,
    2801,
    1,
    '男款',
    'M291 229 L450 125 Q459 191 519 255 Q580 203 597 126 L755 222 856 542 732 590 707 511 716 851 667 879 280 862 324 510 304 556 184 494Z',
  ),
]
export const photoFor = (l: Look) =>
  shoots.find((s) => s.main === l.photoId || s.name === l.name) ?? shoots[0]
