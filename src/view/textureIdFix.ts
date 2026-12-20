import * as Phaser from 'phaser';

type Addition = Phaser.Types.Renderer.WebGL.ShaderAdditionConfig & { additions: { fragmentHeader?: string } };
type Manager = Phaser.Renderer.WebGL.ProgramManager & { roundedTexIds?: boolean };

/** Батчеры, у которых шейдер выбирает текстуру из нескольких по id */
const NODES = ['BatchHandlerQuad', 'BatchHandlerTileSprite', 'BatchHandlerStrip'];

function rounded(a: Addition): Addition {
  const src = a.additions.fragmentHeader;
  if (!src || a.name.endsWith('~r')) return a;
  return {
    ...a,
    // новое имя — новый ключ программы: старый скомпилированный шейдер не переиспользуется
    name: `${a.name}~r`,
    additions: {
      ...a.additions,
      fragmentHeader: src
        .replace(/outTexDatum == /g, 'floor(outTexDatum + 0.5) == ')
        .replace('float texId = outTexDatum;', 'float texId = floor(outTexDatum + 0.5);'),
    },
  };
}

/**
 * Обход ошибки Phaser 4.2.1: шейдер выбирает текстуру сравнением `outTexDatum == float(i)` по интерполированному
 * значению. При повёрнутой камере у больших квадов id приходит как 2.9999998, ни одна ветка не совпадает —
 * квад рисуется прозрачным, и сквозь куски карты города видна пустота (чёрные клинья при тряске).
 * Округляем id в шейдере; один раз на рендерер, правка переживает пересборку программ.
 */
export function roundTextureIds(game: Phaser.Game): void {
  const renderer = game.renderer;
  if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return;
  for (const name of NODES) {
    const node = renderer.renderNodes.getNode(name) as { programManager?: Manager } | null;
    const pm = node?.programManager;
    if (!pm || pm.roundedTexIds) continue;
    pm.roundedTexIds = true;
    const replace = pm.replaceAddition.bind(pm);
    // батчер пересобирает добавку под число текстур в каждом батче: правим и её
    pm.replaceAddition = (n, a) => replace(n, rounded(a as Addition));
    for (const tag of ['TEXTURE', 'TEXRES'])
      for (const a of pm.getAdditionsByTag(tag)) replace(a.name, rounded(a as Addition));
  }
}
