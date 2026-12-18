// The player's number plate: one shared canvas texture used by every car the player owns (garage, menu, highway).
// It shows the player's name, set at sign-in.
import * as THREE from 'three';

let tex = null, text = 'PLAYER';
const W = 512, H = 112;
function draw() {
  const g = tex.image.getContext('2d');
  g.fillStyle = '#f3f2ec'; g.fillRect(0, 0, W, H);
  g.strokeStyle = '#111'; g.lineWidth = 8; g.strokeRect(6, 6, W - 12, H - 12);
  g.fillStyle = '#d81b45'; g.fillRect(14, 14, 54, H - 28);
  g.fillStyle = '#fff'; g.font = '700 26px Arial, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('SB', 41, H / 2 + 2);
  // fit the name into the space right of the badge
  let size = 76; g.font = `700 ${size}px "Chakra Petch", Arial, sans-serif`;
  while (g.measureText(text).width > W - 110 && size > 30) { size -= 2; g.font = `700 ${size}px "Chakra Petch", Arial, sans-serif`; }
  g.fillStyle = '#111'; g.fillText(text, (W + 70) / 2, H / 2 + 4);
  tex.needsUpdate = true;
}
export function plateTexture() {
  if (!tex) {
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4; draw();
    // the plate font may arrive after the first draw
    if (document.fonts && document.fonts.ready) document.fonts.ready.then(draw);
  }
  return tex;
}
export function setPlateText(t) { text = String(t || 'PLAYER').toUpperCase().slice(0, 12); if (tex) draw(); }
export function plateText() { return text; }
