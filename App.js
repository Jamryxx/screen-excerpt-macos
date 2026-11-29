const APP_NAME = '屏幕摘录';
const state = {
  app: null,
  records: null,
  ocr: null,
  region: null,
  capture: null,
  selection: null,
  permissionRequested: false,
  waitingForPermission: false,
  finished: false,
  count: 0,
  characters: 0,
  message: '拖出正文范围。松开鼠标后，边框和保存数量会留在选区旁。'
};

const ui = {};

function action(implementation) {
  return {types: ['void', ['id']], implementation};
}

function registerAppClasses() {
  ObjC.registerSubclass({
    name: 'ScreenExcerptButton',
    superclass: 'NSButton',
    methods: {'acceptsFirstMouse:': function () { return true; }}
  });

  ObjC.registerSubclass({
    name: 'ScreenExcerptActions',
    methods: {
      'chooseRegion:': action(() => chooseRegion()),
      'toggleCapture:': action(() => toggleCapture()),
      'finishCapture:': action(() => finishCapture()),
      'openRecord:': action(() => openRecord(false)),
      'revealRecord:': action(() => openRecord(true)),
      'showControls:': action(() => {
        if (state.capture) pauseCapture('已暂停记录。');
        showControls();
      }),
      'requestPermission:': action(() => requestPermission()),
      'quitRecorder:': action(() => state.app.terminate($())),
      'captureTick:': action(() => captureTick()),
      'screenLayoutChanged:': action(() => screenLayoutChanged()),
    }
  });

  ObjC.registerSubclass({
    name: 'ScreenExcerptPickerWindow',
    superclass: 'NSWindow',
    methods: {
      'canBecomeKeyWindow': function () { return true; },
      'canBecomeMainWindow': function () { return true; }
    }
  });

  ObjC.registerSubclass({
    name: 'ScreenExcerptPickerView',
    superclass: 'NSView',
    methods: {
      'acceptsFirstResponder': function () { return true; },
      'acceptsFirstMouse:': function () { return true; },
      'hitTest:': function () { return this; },
      'resetCursorRects': function () { this.addCursorRectCursor(this.bounds, $.NSCursor.crosshairCursor); },
      'drawRect:': function () { drawPicker(this); },
      'mouseDown:': function (event) { pickerDown(this, event.locationInWindow); },
      'mouseDragged:': function (event) { pickerDragged(this, event.locationInWindow); },
      'mouseUp:': function (event) { pickerUp(this, event.locationInWindow); },
      'keyDown:': function (event) {
        if (event.keyCode === 53) endSelection(null, true);
      },
    }
  });
}

function appButton(title, selector, frame) {
  const button = $.ScreenExcerptButton.alloc.initWithFrame(frame);
  button.title = title;
  button.target = state.actions;
  button.action = selector;
  button.bezelStyle = $.NSBezelStyleRounded;
  return button;
}

function label(title, frame, font, color) {
  const field = $.NSTextField.labelWithString(title);
  field.frame = frame;
  field.font = font;
  field.textColor = color;
  return field;
}

function createControls() {
  const width = 478;
  const height = 230;
  const style = $.NSWindowStyleMaskTitled | $.NSWindowStyleMaskClosable;
  ui.window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer($.NSMakeRect(0, 0, width, height),
    style, $.NSBackingStoreBuffered, false);
  ui.window.title = APP_NAME;
  ui.window.titleVisibility = $.NSWindowTitleHidden;
  ui.window.releasedWhenClosed = false;
  ui.window.tabbingMode = $.NSWindowTabbingModeDisallowed;
  ui.window.center;

  const content = ui.window.contentView;
  const secondaryColor = $.NSColor.secondaryLabelColor;
  const titleFont = $.NSFont.systemFontOfSizeWeight(26, $.NSFontWeightSemibold);
  content.addSubview(label('屏幕摘录', $.NSMakeRect(22, 176, 403, 36), titleFont, $.NSColor.labelColor));
  content.addSubview(label('框选桌面区域，自动识别文字并按出现顺序保存。', $.NSMakeRect(23, 151, 401, 22),
    $.NSFont.systemFontOfSize(13), secondaryColor));

  const box = $.NSBox.alloc.initWithFrame($.NSMakeRect(22, 64, 434, 72));
  box.boxType = $.NSBoxCustom;
  box.borderColor = $.NSColor.separatorColor;
  box.fillColor = $.NSColor.controlBackgroundColor;
  box.cornerRadius = 10;
  box.contentViewMargins = $.NSMakeSize(0, 0);
  content.addSubview(box);
  ui.summary = label('', $.NSMakeRect(12, 45, 374, 17), $.NSFont.systemFontOfSizeWeight(12, $.NSFontWeightSemibold),
    $.NSColor.labelColor);
  ui.detail = $.NSTextField.wrappingLabelWithString('');
  ui.detail.frame = $.NSMakeRect(12, 7, 404, 34);
  ui.detail.font = $.NSFont.systemFontOfSize(12);
  ui.detail.textColor = secondaryColor;
  ui.detail.maximumNumberOfLines = 2;
  box.contentView.addSubview(ui.summary);
  box.contentView.addSubview(ui.detail);

  ui.choose = appButton('框选区域…', 'chooseRegion:', $.NSMakeRect(323, 20, 135, 30));
  ui.choose.keyEquivalent = '\r';
  ui.window.defaultButtonCell = ui.choose.cell;
  ui.toggle = appButton('继续录制', 'toggleCapture:', $.NSMakeRect(220, 20, 97, 30));
  ui.finish = appButton('结束录制', 'finishCapture:', $.NSMakeRect(116, 20, 97, 30));
  ui.privacy = appButton('授权并开始', 'requestPermission:', $.NSMakeRect(190, 20, 127, 30));
  const open = appButton('打开记录', 'openRecord:', $.NSMakeRect(17, 20, 94, 30));
  content.addSubview(ui.choose);
  content.addSubview(ui.toggle);
  content.addSubview(ui.finish);
  content.addSubview(ui.privacy);
  content.addSubview(open);
}

function menuItem(menu, title, selector, key = '') {
  const item = $.NSMenuItem.alloc.initWithTitleActionKeyEquivalent(title, selector || $(), key);
  if (selector) item.target = state.actions;
  menu.addItem(item);
  return item;
}

function createMenu() {
  ui.status = $.NSStatusBar.systemStatusBar.statusItemWithLength($.NSVariableStatusItemLength);
  const menu = $.NSMenu.alloc.init;
  menu.autoenablesItems = false;
  ui.menuSummary = menuItem(menu, '', null);
  ui.menuSummary.enabled = false;
  menu.addItem($.NSMenuItem.separatorItem);
  ui.menuChoose = menuItem(menu, '框选区域…', 'chooseRegion:');
  ui.menuToggle = menuItem(menu, '暂停录制', 'toggleCapture:');
  ui.menuFinish = menuItem(menu, '结束录制', 'finishCapture:');
  menuItem(menu, '显示控制窗口', 'showControls:');
  menu.addItem($.NSMenuItem.separatorItem);
  menuItem(menu, '打开记录', 'openRecord:');
  menuItem(menu, '在访达中显示记录', 'revealRecord:');
  menu.addItem($.NSMenuItem.separatorItem);
  menuItem(menu, '退出屏幕摘录', 'quitRecorder:', 'q');
  ui.status.menu = menu;
}

function refreshUI() {
  const mode = state.capture ? '正在录制' : state.waitingForPermission ? '等待授权' :
    state.region ? '已暂停' : state.finished ? '已结束' : '未开始';
  const summary = `${mode}  ·  本次已保存 ${state.count} 段`;
  ui.menuSummary.title = summary;
  ui.summary.stringValue = summary;
  ui.detail.stringValue = state.message;
  const toggleTitle = state.capture ? '暂停录制' : '继续录制';
  const chooseTitle = state.finished ? '开始新录制…' : '框选区域…';
  ui.choose.title = chooseTitle;
  ui.menuChoose.title = chooseTitle;
  ui.toggle.title = toggleTitle;
  ui.toggle.hidden = !state.region || state.waitingForPermission;
  ui.finish.hidden = !state.region || state.waitingForPermission;
  ui.privacy.title = state.permissionRequested ? '打开系统设置' : '授权并开始';
  ui.privacy.hidden = !state.waitingForPermission;
  ui.menuToggle.title = state.waitingForPermission ? ui.privacy.title : toggleTitle;
  ui.menuToggle.enabled = !!state.region;
  ui.menuFinish.enabled = !!state.region;
  ui.status.button.title = state.capture ? '● 摘录' : '摘录';
  ui.status.button.toolTip = `${APP_NAME}  ·  ${summary}`;
  if (ui.indicator) {
    ui.indicator.caption.stringValue = state.waitingForPermission ? '选区已就绪 · 等待授权' : `${mode} · ${state.characters} 字`;
  }
}

function showControls() {
  if (state.selection) return;
  refreshUI();
  state.app.activateIgnoringOtherApps(true);
  ui.window.makeKeyAndOrderFront($());
}

function requestPermission() {
  if (!state.region || state.selection) return;
  if (hasCapturePermission()) {
    startCapture();
    return;
  }

  state.message = '请在系统设置的「屏幕录制」中打开「屏幕摘录」，然后退出并重新打开本应用。';
  if (!state.permissionRequested) {
    state.permissionRequested = true;
    showControls();
    if (askForCapturePermission()) startCapture();
    return;
  }

  showControls();
  const url = $.NSURL.URLWithString('x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture');
  $.NSWorkspace.sharedWorkspace.openURL(url);
}

function chooseRegion() {
  if (state.selection) return;
  showPicker();
}

function showPicker() {
  const screens = $.NSScreen.screens;
  if (!screens.count) {
    state.message = '当前没有可框选的显示器。';
    showControls();
    return;
  }

  const selection = {
    windows: [],
    drag: null,
    previousApp: $.NSWorkspace.sharedWorkspace.frontmostApplication,
    controlsWereVisible: ui.window.visible,
    wasRecording: !!state.capture,
    wasWaiting: state.waitingForPermission
  };
  state.capture = null;
  state.waitingForPermission = false;
  hideIndicator();
  state.selection = selection;
  ui.window.orderOut($());
  refreshUI();

  try {
    for (let index = 0; index < screens.count; index += 1) {
      const screen = screens.objectAtIndex(index);
      const frame = screen.frame;
      const window = $.ScreenExcerptPickerWindow.alloc.initWithContentRectStyleMaskBackingDeferScreen(
        frame, $.NSWindowStyleMaskBorderless, $.NSBackingStoreBuffered, false, screen
      );
      window.setFrameDisplay(frame, false);
      window.releasedWhenClosed = false;
      window.opaque = false;
      window.hasShadow = false;
      window.backgroundColor = $.NSColor.clearColor;
      window.level = $.NSPopUpMenuWindowLevel + 1;
      window.collectionBehavior = $.NSWindowCollectionBehaviorCanJoinAllSpaces |
        $.NSWindowCollectionBehaviorFullScreenAuxiliary | $.NSWindowCollectionBehaviorStationary |
        $.NSWindowCollectionBehaviorIgnoresCycle;

      const view = $.ScreenExcerptPickerView.alloc.initWithFrame($.NSMakeRect(0, 0, frame.size.width, frame.size.height));
      const hint = label('拖动框选文字区域  ·  Esc 取消', $.NSMakeRect((frame.size.width - 316) / 2,
        frame.size.height - 120, 316, 46), $.NSFont.systemFontOfSizeWeight(15, $.NSFontWeightSemibold), $.NSColor.whiteColor);
      hint.alignment = $.NSTextAlignmentCenter;
      hint.wantsLayer = true;
      hint.layer.backgroundColor = $.NSColor.colorWithWhiteAlpha(0.08, 0.92).CGColor;
      hint.layer.cornerRadius = 12;
      hint.cell.usesSingleLineMode = true;
      view.addSubview(hint);
      window.contentView = view;
      window.initialFirstResponder = view;
      const id = displayID(screen);
      selection.windows.push({window, view, hint, frame, id, bounds: $.CGDisplayBounds(id)});
    }

    state.app.activateIgnoringOtherApps(true);
    const pointer = $.NSEvent.mouseLocation;
    let key = selection.windows[0];
    for (const entry of selection.windows) {
      entry.window.orderFrontRegardless;
      if ($.NSPointInRect(pointer, entry.frame)) key = entry;
    }
    key.window.makeKeyAndOrderFront($());
    key.window.makeFirstResponder(key.view);
  } catch (error) {
    endSelection(null, false);
    pauseCapture(`无法打开框选界面。${error.message}`);
    showControls();
  }
}

function pickerDown(view, point) {
  const selection = state.selection;
  if (!selection) return;
  const entry = selection.windows.find(item => item.window.windowNumber === view.window.windowNumber);
  if (!entry) return;
  selection.drag = {entry, start: point, end: point};
  for (const item of selection.windows) item.hint.hidden = true;
  view.needsDisplay = true;
}

function pickerDragged(view, point) {
  const drag = state.selection && state.selection.drag;
  if (!drag) return;
  drag.end = point;
  view.needsDisplay = true;
}

function pickerUp(view, point) {
  const selection = state.selection;
  if (!selection || !selection.drag) return;
  const {entry, start} = selection.drag;
  const rect = selectedRegion(entry.frame, entry.bounds, start, point);
  if (rect.size.width < 36 || rect.size.height < 24) {
    selection.drag = null;
    for (const item of selection.windows) {
      item.hint.hidden = false;
      item.hint.stringValue = '请拖出更大的区域  ·  Esc 取消';
    }
    view.needsDisplay = true;
    return;
  }
  endSelection({rect, display: entry.id, bounds: entry.bounds, screenFrame: entry.frame}, false);
}

function drawPicker(view) {
  const area = view.bounds;
  const drag = state.selection && state.selection.drag;
  $.NSRectFillUsingOperation(area, $.NSCompositingOperationClear);
  const shade = $.NSColor.colorWithWhiteAlpha(0, 0.39);
  shade.setFill;
  if (!drag || drag.entry.window.windowNumber !== view.window.windowNumber) {
    $.NSRectFill(area);
    return;
  }
  const width = area.size.width;
  const height = area.size.height;
  const clipX = x => Math.min(width, Math.max(0, x));
  const clipY = y => Math.min(height, Math.max(0, y));
  const left = clipX(Math.min(drag.start.x, drag.end.x));
  const right = clipX(Math.max(drag.start.x, drag.end.x));
  const bottom = clipY(Math.min(drag.start.y, drag.end.y));
  const top = clipY(Math.max(drag.start.y, drag.end.y));
  $.NSRectFill($.NSMakeRect(0, 0, width, bottom));
  $.NSRectFill($.NSMakeRect(0, top, width, height - top));
  $.NSRectFill($.NSMakeRect(0, bottom, left, top - bottom));
  $.NSRectFill($.NSMakeRect(right, bottom, width - right, top - bottom));
  $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.3, 0.83, 1, 1).setStroke;
  const border = $.NSBezierPath.bezierPathWithRect($.NSMakeRect(left, bottom, right - left, top - bottom));
  border.lineWidth = 2;
  border.stroke;
}

function endSelection(region, cancelled) {
  const selection = state.selection;
  if (!selection) return;
  state.selection = null;
  for (const {window} of selection.windows) window.orderOut($());
  if (cancelled && selection.wasWaiting && state.region) {
    startCapture();
    return;
  }
  if (cancelled && selection.controlsWereVisible) {
    state.message = '已取消框选。';
    showControls();
    return;
  }
  const previous = selection.previousApp;
  if (previous && !previous.isNil() && previous.processIdentifier !== $.NSProcessInfo.processInfo.processIdentifier) {
    previous.activateWithOptions($.NSApplicationActivateIgnoringOtherApps);
  } else {
    state.app.deactivate;
  }
  if (region) {
    if (state.finished) startNewSession(state.records.folder);
    state.region = region;
    startCapture();
  } else if (cancelled && selection.wasRecording && state.region) {
    startCapture();
  } else {
    refreshUI();
  }
}

function styleOverlay(window, frame, level) {
  window.setFrameDisplay(frame, false);
  window.releasedWhenClosed = false;
  window.opaque = false;
  window.hasShadow = false;
  window.backgroundColor = $.NSColor.clearColor;
  window.hidesOnDeactivate = false;
  window.level = level;
  window.collectionBehavior = $.NSWindowCollectionBehaviorCanJoinAllSpaces |
    $.NSWindowCollectionBehaviorFullScreenAuxiliary | $.NSWindowCollectionBehaviorStationary |
    $.NSWindowCollectionBehaviorIgnoresCycle;
}

function showIndicator({rect, bounds, screenFrame}, mode) {
  hideIndicator();
  const waiting = mode === 'waiting';
  const paused = mode === 'paused';
  const {width, height} = rect.size;
  const x = screenFrame.origin.x + rect.origin.x - bounds.origin.x;
  const y = screenFrame.origin.y + screenFrame.size.height - (rect.origin.y - bounds.origin.y) - height;
  const badgeWidth = waiting ? 174 : 284;
  const badgeHeight = 35;
  const gap = 6;
  const screenTop = screenFrame.origin.y + screenFrame.size.height;
  const screenRight = screenFrame.origin.x + screenFrame.size.width;
  const badgeX = Math.max(screenFrame.origin.x, Math.min(x, screenRight - badgeWidth));
  let badgeY = y + height + gap;
  if (badgeY + badgeHeight + 30 > screenTop) {
    badgeY = y - gap - badgeHeight;
    if (badgeY < screenFrame.origin.y) badgeY = Math.max(y, y + height - gap - badgeHeight - 26);
  }

  const accent = waiting || paused ? $.NSColor.colorWithSRGBRedGreenBlueAlpha(1, 0.69, 0.2, 1) :
    $.NSColor.colorWithSRGBRedGreenBlueAlpha(1, 0.29, 0.25, 1);
  let window = null;
  if (!paused) {
    const frame = $.NSMakeRect(x, y, width, height);
    window = $.NSWindow.alloc.initWithContentRectStyleMaskBackingDefer(frame,
      $.NSWindowStyleMaskBorderless, $.NSBackingStoreBuffered, false);
    styleOverlay(window, frame, $.NSStatusWindowLevel);
    window.ignoresMouseEvents = true;
    const edge = window.contentView;
    edge.wantsLayer = true;
    edge.layer.borderColor = accent.CGColor;
    edge.layer.borderWidth = 2.5;
    edge.layer.cornerRadius = 4;
  }

  // Keep the small toolbar interactive while the outline and document remain click-through.
  const badgeFrame = $.NSMakeRect(badgeX, badgeY, badgeWidth, badgeHeight);
  const toolbar = $.NSPanel.alloc.initWithContentRectStyleMaskBackingDefer(badgeFrame,
    $.NSWindowStyleMaskBorderless | $.NSWindowStyleMaskNonactivatingPanel, $.NSBackingStoreBuffered, false);
  styleOverlay(toolbar, badgeFrame, $.NSStatusWindowLevel + 1);
  toolbar.becomesKeyOnlyIfNeeded = true;
  toolbar.ignoresMouseEvents = waiting;
  toolbar.appearance = $.NSAppearance.appearanceNamed($.NSAppearanceNameDarkAqua);
  const dark = $.NSColor.colorWithSRGBRedGreenBlueAlpha(0.11, 0.12, 0.15, 0.97);
  const badge = toolbar.contentView;
  badge.wantsLayer = true;
  badge.layer.backgroundColor = dark.CGColor;
  badge.layer.cornerRadius = 7;
  const dot = $.NSView.alloc.initWithFrame($.NSMakeRect(10, 14, 7, 7));
  dot.wantsLayer = true;
  dot.layer.backgroundColor = accent.CGColor;
  dot.layer.cornerRadius = 3.5;
  badge.addSubview(dot);
  const caption = label('', $.NSMakeRect(23, 9, waiting ? 145 : 132, 17),
    $.NSFont.systemFontOfSizeWeight(12, $.NSFontWeightSemibold), $.NSColor.whiteColor);
  badge.addSubview(caption);
  if (!waiting) {
    badge.addSubview(appButton(paused ? '继续' : '暂停', 'toggleCapture:', $.NSMakeRect(156, 3, 58, 29)));
    badge.addSubview(appButton('结束', 'finishCapture:', $.NSMakeRect(218, 3, 58, 29)));
  }
  ui.indicator = {window, toolbar, caption};
  if (window) window.orderFrontRegardless;
  toolbar.orderFrontRegardless;
}

function hideIndicator() {
  if (!ui.indicator) return;
  if (ui.indicator.window) ui.indicator.window.close;
  ui.indicator.toolbar.close;
  ui.indicator = null;
}

function startCapture() {
  if (!state.region) return;
  state.capture = null;
  state.waitingForPermission = !hasCapturePermission();
  try {
    showIndicator(state.region, state.waitingForPermission ? 'waiting' : 'recording');
    if (state.waitingForPermission) {
      state.message = state.permissionRequested ? '请点「打开系统设置」允许屏幕录制，再退出并重新打开本应用。' :
        '选区已就绪。请点「授权并开始」，在 macOS 中允许屏幕录制。';
      showControls();
      return;
    }
    ui.window.orderOut($());
    state.capture = {after: Date.now() + 300, gate: new FrameGate(), failures: 0};
    state.message = '正在观察红色边框内的文字。用选区旁的按钮暂停或结束。';
    refreshUI();
  } catch (error) {
    pauseCapture(`无法显示选区。${error.message}`);
    showControls();
  }
}

function pauseCapture(message) {
  state.capture = null;
  state.waitingForPermission = false;
  hideIndicator();
  state.message = message;
  refreshUI();
}

function toggleCapture() {
  if (state.capture) {
    pauseCapture('已暂停录制。继续后会写入同一份记录。');
    try {
      showIndicator(state.region, 'paused');
      refreshUI();
    } catch (error) {
      showControls();
    }
  } else if (state.waitingForPermission) {
    requestPermission();
  } else if (state.region) {
    startCapture();
  } else if (!state.region) {
    chooseRegion();
  }
}

function finishCapture() {
  if (!state.region || state.selection) return;
  state.region = null;
  state.finished = true;
  pauseCapture('本次录制已结束。点「打开记录」即可查看。');
  showControls();
}

function screenLayoutChanged() {
  if (state.selection) endSelection(null, false);
  if (state.region) {
    state.region = null;
    pauseCapture('显示器布局已变化，请重新框选文字区域。');
  }
}

function captureTick() {
  const capture = state.capture;
  if (!capture || Date.now() < capture.after) return;
  // AppKit owns the timer's autorelease pool. The JXA bridge retains returned objects.
  try {
    const {rect, display, bounds} = state.region;
    if (!$.CGRectEqualToRect($.CGDisplayBounds(display), bounds)) {
      screenLayoutChanged();
      return;
    }
    if (!hasCapturePermission()) {
      startCapture();
      return;
    }
    const indicator = ui.indicator && Number(ui.indicator.window.windowNumber);
    if (!indicator || indicator < 1) throw new Error('选区窗口已关闭，请重新框选。');
    useScreenImage(rect, indicator, image => {
      const pixels = pixelData(image);
      const sample = capture.gate.sample(pixels, Date.now(), (current, previous) => current.isEqualToData(previous));
      if (!sample) return;
      const text = state.ocr.recognizeImage(image);
      capture.gate.accept(text, sample, finishPage);
    });
    capture.failures = 0;
  } catch (error) {
    capture.failures += 1;
    if (capture.failures >= 3) {
      pauseCapture(`记录已暂停。${error.message}`);
      showControls();
    }
  }
}

function finishPage(text) {
  const result = state.records.append(text);
  state.count = result.count;
  state.characters = result.characters;
  state.message = result.kind === 'saved' ? '已追加新的文字。' : '已跳过记录中已有的文字。';
  refreshUI();
}

function openRecord(reveal) {
  if (state.selection) return;
  if (state.capture) pauseCapture('已暂停录制。阅读完记录后可从菜单栏继续。');
  else if (ui.indicator && !state.waitingForPermission) hideIndicator();
  try {
    state.records.ensureExists();
    const url = $.NSURL.fileURLWithPath(state.records.path);
    const workspace = $.NSWorkspace.sharedWorkspace;
    if (reveal) workspace.activateFileViewerSelectingURLs($.NSArray.arrayWithObject(url));
    else if (!workspace.openURL(url)) throw new Error('未能打开记录文件。');
  } catch (error) {
    state.message = error.message;
    showControls();
  }
}

function startNewSession(folder) {
  if (state.selection) endSelection(null, false);
  const previousPath = state.records && state.records.path;
  state.records = RecordFile.forNewSession(folder, previousPath);
  state.region = null;
  state.finished = false;
  state.count = 0;
  state.characters = 0;
  pauseCapture('本次使用将保存到一份新记录。拖出正文范围即可开始。');
}

function run() {
  if (state.app) return;
  state.app = $.NSApplication.sharedApplication;
  registerAppClasses();
  state.actions = $.ScreenExcerptActions.alloc.init;
  state.ocr = new LocalOCR();
  createControls();
  createMenu();
  startNewSession(`${$.NSHomeDirectory().js}/Library/Application Support/${APP_NAME}`);
  $.NSNotificationCenter.defaultCenter.addObserverSelectorNameObject(state.actions, 'screenLayoutChanged:',
    $.NSApplicationDidChangeScreenParametersNotification, $());
  state.timer = $.NSTimer.timerWithTimeIntervalTargetSelectorUserInfoRepeats(0.42, state.actions, 'captureTick:', $(), true);
  state.timer.tolerance = 0.05;
  $.NSRunLoop.mainRunLoop.addTimerForMode(state.timer, $.NSRunLoopCommonModes);
  showControls();
}

function reopen() {
  if (!state.app) return;
  startNewSession(state.records.folder);
  showControls();
}

function quit() {
  if (state.timer) state.timer.invalidate;
  hideIndicator();
}
