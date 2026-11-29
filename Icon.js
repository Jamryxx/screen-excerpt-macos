// Draw the Finder and permission-dialog icon using Core Graphics.
ObjC.import('CoreGraphics');
ObjC.import('ImageIO');

function run(args) {
  const directory = args[0];
  const variants = [16, 32, 128, 256, 512];
  for (const size of variants) {
    drawIcon(`${directory}/icon_${size}x${size}.png`, size);
    drawIcon(`${directory}/icon_${size}x${size}@2x.png`, size * 2);
  }
}

function drawIcon(path, size) {
  const space = $.CGColorSpaceCreateDeviceRGB();
  const canvas = $.CGBitmapContextCreate(null, size, size, 8, size * 4, space, $.kCGImageAlphaPremultipliedLast);
  $.CGContextScaleCTM(canvas, size / 1024, size / 1024);
  const tile = $.CGPathCreateWithRoundedRect($.CGRectMake(92, 92, 840, 840), 192, 192, null);
  $.CGContextAddPath(canvas, tile);
  $.CGContextSetRGBFillColor(canvas, 0.067, 0.137, 0.22, 1);
  $.CGContextFillPath(canvas);

  $.CGContextSetLineCap(canvas, $.kCGLineCapRound);
  $.CGContextSetLineJoin(canvas, $.kCGLineJoinRound);
  $.CGContextSetLineWidth(canvas, 48);
  $.CGContextSetRGBStrokeColor(canvas, 0.35, 0.88, 0.86, 1);
  const corner = (x, y, dx, dy) => {
    $.CGContextMoveToPoint(canvas, x, y + dy);
    $.CGContextAddLineToPoint(canvas, x, y);
    $.CGContextAddLineToPoint(canvas, x + dx, y);
  };
  corner(302, 302, 97, 97);
  corner(722, 302, -97, 97);
  corner(302, 722, 97, -97);
  corner(722, 722, -97, -97);
  $.CGContextStrokePath(canvas);

  $.CGContextSetLineWidth(canvas, 37);
  $.CGContextSetRGBStrokeColor(canvas, 0.97, 0.98, 1, 1);
  for (const [y, end] of [[594, 608], [512, 633], [430, 556]]) {
    $.CGContextMoveToPoint(canvas, 391, y);
    $.CGContextAddLineToPoint(canvas, end, y);
  }
  $.CGContextStrokePath(canvas);

  const url = $.NSURL.fileURLWithPath(path);
  const output = $.CGImageDestinationCreateWithURL(url, $('public.png'), 1, null);
  $.CGImageDestinationAddImage(output, $.CGBitmapContextCreateImage(canvas), null);
  if (!$.CGImageDestinationFinalize(output)) throw new Error(`无法生成图标 ${path}`);
}
