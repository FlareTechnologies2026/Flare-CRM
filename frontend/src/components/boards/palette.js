// Label and board colours. Keep the keys in sync with LABEL_COLORS / BOARD_COLORS in backend/models/Board.js.
// Each colour carries its own text colour, chosen for WCAG AA contrast against the fill.
export const LABEL_PALETTE = {
  green:       { name: 'Green',       bg: '#00C851', fg: '#04140A' },
  yellow:      { name: 'Yellow',      bg: '#FFD700', fg: '#1F1A00' },
  orange:      { name: 'Orange',      bg: '#FF8C00', fg: '#1F1000' },
  red:         { name: 'Red',         bg: '#FF4500', fg: '#1A0A00' },
  purple:      { name: 'Purple',      bg: '#7B2FBE', fg: '#FFFFFF' },
  blue:        { name: 'Blue',        bg: '#0099FF', fg: '#001322' },
  teal:        { name: 'Teal',        bg: '#00C9B1', fg: '#00201C' },
  slate:       { name: 'Slate',       bg: '#475569', fg: '#FFFFFF' },
  dark_green:  { name: 'Dark green',  bg: '#0B7A3E', fg: '#FFFFFF' },
  dark_yellow: { name: 'Dark yellow', bg: '#8A6D00', fg: '#FFFFFF' },
  dark_orange: { name: 'Dark orange', bg: '#B35F00', fg: '#FFFFFF' },
  dark_red:    { name: 'Dark red',    bg: '#B33000', fg: '#FFFFFF' },
  dark_purple: { name: 'Dark purple', bg: '#4F1D80', fg: '#FFFFFF' },
  dark_blue:   { name: 'Dark blue',   bg: '#0B5FA8', fg: '#FFFFFF' },
  dark_teal:   { name: 'Dark teal',   bg: '#00796B', fg: '#FFFFFF' },
  dark_slate:  { name: 'Dark slate',  bg: '#1E293B', fg: '#FFFFFF' }
};
export const LABEL_COLOR_KEYS = Object.keys(LABEL_PALETTE);

export const BOARD_PALETTE = {
  orange:    { name: 'Orange',    hex: '#FF8C00' },
  red:       { name: 'Red',       hex: '#FF4500' },
  purple:    { name: 'Purple',    hex: '#7B2FBE' },
  blue:      { name: 'Blue',      hex: '#0099FF' },
  teal:      { name: 'Teal',      hex: '#00C9B1' },
  green:     { name: 'Green',     hex: '#00C851' },
  slate:     { name: 'Slate',     hex: '#475569' },
  dark_blue: { name: 'Dark blue', hex: '#0B5FA8' }
};
export const BOARD_COLOR_KEYS = Object.keys(BOARD_PALETTE);
export const boardHex = (key) => (BOARD_PALETTE[key] || BOARD_PALETTE.orange).hex;
