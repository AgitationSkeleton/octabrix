/**
 * famfamfam Silk icons (Mark James, CC BY 2.5, http://www.famfamfam.com/lab/icons/silk/).
 * Only the icons the game uses are copied into public/icons/silk/ (see ATTRIBUTION.md there);
 * the credit is also shown in Help > About.
 */
export type SilkIcon =
  | 'page_white'
  | 'page_white_world'
  | 'folder'
  | 'disk'
  | 'page_white_code'
  | 'door_out'
  | 'arrow_undo'
  | 'arrow_redo'
  | 'cog'
  | 'user_edit'
  | 'control_play_blue'
  | 'world'
  | 'group'
  | 'keyboard'
  | 'controller'
  | 'information'
  | 'arrow_out'
  | 'arrow_inout'
  | 'page_copy'
  | 'brick_delete'
  | 'brick_add'
  | 'paintbrush'
  | 'shape_handles'
  | 'layers'
  | 'lock'
  | 'anchor'
  | 'wrench'
  | 'accept'
  | 'cross';

/** Every icon in use (tests load each one to check for missing files). */
export const SILK_ICONS: SilkIcon[] = [
  'page_white', 'page_white_world', 'folder', 'disk', 'page_white_code', 'door_out', 'arrow_undo', 'arrow_redo', 'cog',
  'user_edit', 'control_play_blue', 'world', 'group', 'keyboard', 'controller', 'information', 'arrow_out', 'arrow_inout',
  'page_copy', 'brick_delete', 'brick_add', 'paintbrush', 'shape_handles', 'layers', 'lock', 'anchor', 'wrench', 'accept', 'cross',
];

export const silkURL = (name: SilkIcon) => `icons/silk/${name}.png`;

/** A 16 x 16 Silk icon image (decorative: empty alt text, so labels and textContent stay the same). */
export function silkIcon(name: SilkIcon, cls = ''): HTMLImageElement {
  const img = document.createElement('img');
  img.className = 'silk' + (cls ? ' ' + cls : '');
  img.src = silkURL(name);
  img.width = 16;
  img.height = 16;
  img.alt = '';
  img.draggable = false;
  img.dataset.silk = name;
  return img;
}
