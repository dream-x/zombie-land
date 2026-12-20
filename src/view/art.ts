import * as Phaser from 'phaser';

/**
 * Рисованные спрайты (src/assets/sprites/*.png, нарезка — tools/sprites-cut.py). Нарисованы вдвое мельче игрового
 * пикселя: 2 текселя на пиксель, поэтому объект с такой текстурой создаётся через half().
 */
const urls = import.meta.glob<string>('../assets/sprites/*.png', { eager: true, query: '?url', import: 'default' });
const images = new Map<string, HTMLImageElement>();

/** Загрузить все картинки до старта игры: текстуры потом создаются синхронно. Не загрузилась — остаётся спрайт кодом. */
export function loadArt(): Promise<void> {
  return Promise.all(
    Object.entries(urls).map(
      ([path, url]) =>
        new Promise<void>((done) => {
          const img = new Image();
          img.onload = () => {
            images.set(path.slice(path.lastIndexOf('/') + 1, -4), img);
            done();
          };
          img.onerror = () => done();
          img.src = url;
        }),
    ),
  ).then(() => undefined);
}

export const hasArt = (key: string): boolean => images.has(key);

/** Загруженная картинка для рисования на обычном канвасе (живые портреты и фон меню); ещё не загрузилась — undefined */
export const artImage = (key: string): HTMLImageElement | undefined => images.get(key);

/** Текстура из картинки; false — картинки нет, рисуйте кодом */
export function addArt(scene: Phaser.Scene, key: string): boolean {
  const img = images.get(key);
  if (!img) return false;
  if (!scene.textures.exists(key)) scene.textures.addImage(key, img);
  return true;
}

/** Объект с рисованной текстурой: setScale(1) — обычный игровой размер. origin — где центр тела по длине спрайта. */
export function half<T extends Phaser.GameObjects.Image>(img: T, originX = 0.5): T {
  if (!hasArt(img.texture.key)) return img;
  const base = img.setScale.bind(img);
  img.setScale = (x = 1, y = x): T => base(x * 0.5, y * 0.5) as T;
  return img.setOrigin(originX, 0.5).setScale(1);
}

/** Пиксели картинки строками цветов (#rrggbb | null): для спрайтов, которые собираются из частей кодом */
export function artPixels(key: string): { w: number; h: number; data: (string | null)[] } | null {
  const img = images.get(key);
  if (!img) return null;
  const c = document.createElement('canvas');
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext('2d')!;
  g.drawImage(img, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height).data;
  const data: (string | null)[] = [];
  for (let i = 0; i < d.length; i += 4)
    data.push(
      d[i + 3] < 128 ? null : '#' + ((1 << 24) | (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]).toString(16).slice(1),
    );
  return { w: c.width, h: c.height, data };
}
