export const VIEW_W = 400;
export const VIEW_H = 225;
/** Канвас рендерится в VIEW × ZOOM: повёрнутые спрайты остаются читаемыми */
export const ZOOM = 2;
export const CELL = 16;
export const STEP = 1 / 60;

export const COLOR = {
  void: 0x0d0a14,
  floor: 0x2a1b3d,
  wall: 0x3d2a57,
  zombie: 0x7dff3a,
  loot: 0xff3ea5,
  paper: 0xf2e6c8,
  yellow: 0xffd21f,
  red: 0xe02b2b,
} as const;
