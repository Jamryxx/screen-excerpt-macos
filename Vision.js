ObjC.import('AppKit');
ObjC.import('CoreGraphics');
ObjC.import('Vision');
ObjC.import('QuartzCore');
ObjC.bindFunction('CGPreflightScreenCaptureAccess', ['bool', []]);
ObjC.bindFunction('CGRequestScreenCaptureAccess', ['bool', []]);

function hasCapturePermission() {
  return $.CGPreflightScreenCaptureAccess();
}

function askForCapturePermission() {
  return $.CGRequestScreenCaptureAccess();
}

function displayID(screen) {
  return Number(screen.deviceDescription.objectForKey('NSScreenNumber').unsignedIntValue);
}

function selectedRegion(screenFrame, displayBounds, a, b) {
  const x = Math.max(0, Math.floor(Math.min(a.x, b.x)));
  const y = Math.max(0, Math.floor(Math.min(a.y, b.y)));
  const right = Math.min(screenFrame.size.width, Math.ceil(Math.max(a.x, b.x)));
  const top = Math.min(screenFrame.size.height, Math.ceil(Math.max(a.y, b.y)));
  return $.CGRectMake(displayBounds.origin.x + x, displayBounds.origin.y + screenFrame.size.height - top,
    Math.max(0, right - x), Math.max(0, top - y));
}

function useScreenImage(rect, indicatorWindowNumber, callback) {
  // Capture the windows behind the indicator, even if its badge overlaps the text area.
  const image = $.CGWindowListCreateImage(rect, $.kCGWindowListOptionOnScreenBelowWindow, indicatorWindowNumber,
    $.kCGWindowImageBestResolution);
  if (!image || (typeof image.isNil === 'function' && image.isNil())) throw new Error('未能读取所选的屏幕区域。');
  return callback(image);
}

function pixelData(image) {
  const data = $.CGDataProviderCopyData($.CGImageGetDataProvider(image));
  if (!data || (typeof data.isNil === 'function' && data.isNil())) throw new Error('未能读取截图像素。');
  return typeof data.isEqualToData === 'function' ? data : ObjC.castRefToObject(data);
}

class LocalOCR {
  constructor() {
    this.request = $.VNRecognizeTextRequest.alloc.init;
    this.request.recognitionLevel = 0;
    this.request.recognitionLanguages = ['zh-Hans', 'zh-Hant', 'en-US'];
    this.request.usesLanguageCorrection = true;
  }

  recognize(handler) {
    const error = $();
    if (!handler.performRequestsError($.NSArray.arrayWithObject(this.request), error)) {
      throw new Error(errorMessage(error, '屏幕文字识别失败。'));
    }
    const observations = this.request.results;
    const lines = [];
    for (let index = 0; index < observations.count; index += 1) {
      const observation = observations.objectAtIndex(index);
      const candidates = observation.topCandidates(1);
      if (!candidates.count) continue;
      const text = candidates.firstObject.string.js.trim();
      if (!text) continue;
      const box = observation.boundingBox;
      lines.push({
        text,
        middle: 1 - box.origin.y - box.size.height / 2,
        height: box.size.height,
        left: box.origin.x,
        right: box.origin.x + box.size.width
      });
    }
    return pageInReadingOrder(lines);
  }

  recognizeImage(image) {
    const handler = $.VNImageRequestHandler.alloc.initWithCGImageOptions(image, $.NSDictionary.dictionary);
    return this.recognize(handler);
  }
}
