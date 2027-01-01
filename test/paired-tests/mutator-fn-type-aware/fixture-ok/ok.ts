new Array().sort();
// prettier-ignore
(new Array()).sort();
const b = [1, 2].sort();

// ptsl-disable-next-line typecast
const canvas = document.getElementById('canvas') as HTMLCanvasElement | null;
if (canvas) {
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fill();
  }
}

class Some {
  eigen() {
    return this;
  }
  sort() {
    return this;
  }
}
new Some().sort();
new Some().eigen().sort();
