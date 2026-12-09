import type { Editor } from '@editor/editor';
import { pickFile } from '@platform/files';
import { addUserFont, rasterizeFont, removeUserFont, type UserFont } from '@platform/fonts';

/** The text tool's font id for a loaded font. */
export const userFontKey = (font: UserFont): string => `user:${font.id}`;

/** Sets text in a loaded font, drawn at `size` pixels. */
export async function applyUserFont(
  editor: Editor,
  font: UserFont,
  size = editor.getState().textOptions.size,
): Promise<void> {
  try {
    const pixelFont = await rasterizeFont(font, size);
    editor.setTextOptions({ size: Math.max(4, Math.min(256, Math.round(size))) });
    editor.setTextFont(userFontKey(font), pixelFont);
  } catch {
    editor.notify(`Couldn't use ${font.name}`);
  }
}

/** File › Load Font…: adds a .ttf/.otf to the library and sets text in it. */
export async function loadFontFile(editor: Editor): Promise<void> {
  const file = await pickFile('.ttf,.otf');
  if (!file) return;
  try {
    const font = await addUserFont(file);
    await applyUserFont(editor, font);
    editor.setTool('text');
    editor.notify(`Loaded ${font.name}`);
  } catch (e) {
    editor.notify(
      e instanceof Error
        ? e.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        : `Couldn't load ${file.name}`,
    );
  }
}

/** Removes a loaded font; text set in it goes back to Classic. */
export async function forgetUserFont(editor: Editor, font: UserFont): Promise<void> {
  await removeUserFont(font.id);
  if (editor.getState().textOptions.font === userFontKey(font)) editor.setTextFont('classic');
}
