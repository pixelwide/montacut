#import <AppKit/AppKit.h>
#import <Foundation/Foundation.h>
#import <WebKit/WebKit.h>
#include <stdio.h>
#include <unistd.h>
#include <dlfcn.h>

static FILE *gLog;
static void logmsg(NSString *s) {
  if (!gLog) { const char *p = getenv("MONTA_LOG"); gLog = fopen(p ? p : "/tmp/monta-gui-driver.log", "a"); }
  if (gLog) { fprintf(gLog, "%s\n", s.UTF8String); fflush(gLog); }
}
static NSWindow *mainWin(void) {
  for (NSWindow *w in NSApp.windows) {
    if (w.isVisible && [w.title containsString:@"Montacut Desktop Editor"]) return w;
  }
  for (NSWindow *w in NSApp.windows) { if (w.isVisible) return w; }
  return NSApp.mainWindow ?: NSApp.windows.firstObject;
}
static NSString *winInfo(NSWindow *w) {
  if (!w) return @"nil";
  NSRect fr = w.frame;
  return [NSString stringWithFormat:@"win#%ld key=%d main=%d active=%d title=%@ frame=%.0f,%.0f,%.0f,%.0f", (long)w.windowNumber, w.isKeyWindow, w.isMainWindow, NSApp.isActive, w.title, fr.origin.x, fr.origin.y, fr.size.width, fr.size.height];
}
static NSView *findWebView(NSView *v) {
  if (!v) return nil;
  NSString *cn = NSStringFromClass([v class]);
  Class wk = NSClassFromString(@"WKWebView");
  if ((wk && [v isKindOfClass:wk]) || [cn containsString:@"WKWebView"]) return v;
  for (NSView *sub in v.subviews) { NSView *r = findWebView(sub); if (r) return r; }
  return nil;
}
static NSView *webView(void) { NSWindow *w = mainWin(); return w ? findWebView(w.contentView) : nil; }

// x,y are CSS/top-left coordinates relative to webview content
static NSPoint cssToWin(NSWindow *w, NSView *wv, double x, double y) {
  NSRect wf = wv.frame;
  // wv.frame is in contentView coords; convert point from wv (flipped? WKWebView is flipped: top-left origin)
  NSPoint p = NSMakePoint(x, y);
  NSPoint inContent = [wv convertPoint:p toView:w.contentView];
  // window base coords: contentView frame origin offset
  NSRect cvf = w.contentView.frame;
  return NSMakePoint(inContent.x + cvf.origin.x, inContent.y + cvf.origin.y);
}
static NSView *gWV;
static void sendMouse(NSWindow *w, NSEventType type, NSPoint loc, CGMouseButton button, NSEventModifierFlags mods, NSInteger clickCount) {
  NSEvent *ev = [NSEvent mouseEventWithType:type location:loc modifierFlags:mods timestamp:[[NSProcessInfo processInfo] systemUptime] windowNumber:w.windowNumber context:nil eventNumber:0 clickCount:clickCount pressure:(type==NSEventTypeLeftMouseUp||type==NSEventTypeRightMouseUp)?0.0:1.0];
  if (gWV) {
    switch (type) {
      case NSEventTypeLeftMouseDown: [gWV mouseDown:ev]; break;
      case NSEventTypeLeftMouseUp: [gWV mouseUp:ev]; break;
      case NSEventTypeLeftMouseDragged: [gWV mouseDragged:ev]; break;
      case NSEventTypeRightMouseDown: [gWV rightMouseDown:ev]; break;
      case NSEventTypeRightMouseUp: [gWV rightMouseUp:ev]; break;
      case NSEventTypeRightMouseDragged: [gWV rightMouseDragged:ev]; break;
      case NSEventTypeMouseMoved: [gWV mouseMoved:ev]; break;
      default: [w sendEvent:ev]; break;
    }
  } else [w sendEvent:ev];
}
static void doClick(NSWindow *w, NSView *wv, double x, double y, BOOL right, NSInteger count) {
  NSPoint p = cssToWin(w, wv, x, y);
  NSEventModifierFlags mods = 0;
  // move first
  sendMouse(w, NSEventTypeMouseMoved, p, 0, mods, 0);
  usleep(30000);
  NSEventType down = right ? NSEventTypeRightMouseDown : NSEventTypeLeftMouseDown;
  NSEventType up = right ? NSEventTypeRightMouseUp : NSEventTypeLeftMouseUp;
  sendMouse(w, down, p, right?1:0, mods, count);
  usleep(40000);
  sendMouse(w, up, p, right?1:0, mods, count);
}
static void doDrag(NSWindow *w, NSView *wv, double x1, double y1, double x2, double y2, int steps, BOOL right) {
  NSPoint p1 = cssToWin(w, wv, x1, y1);
  NSEventModifierFlags mods = 0;
  sendMouse(w, NSEventTypeMouseMoved, p1, 0, mods, 0);
  usleep(30000);
  sendMouse(w, right?NSEventTypeRightMouseDown:NSEventTypeLeftMouseDown, p1, right?1:0, mods, 1);
  usleep(50000);
  for (int i = 1; i <= steps; i++) {
    double t = (double)i / (double)steps;
    NSPoint p = cssToWin(w, wv, x1 + (x2-x1)*t, y1 + (y2-y1)*t);
    sendMouse(w, right?NSEventTypeRightMouseDragged:NSEventTypeLeftMouseDragged, p, right?1:0, mods, 1);
    usleep(20000);
  }
  NSPoint p2 = cssToWin(w, wv, x2, y2);
  usleep(50000);
  sendMouse(w, right?NSEventTypeRightMouseUp:NSEventTypeLeftMouseUp, p2, right?1:0, mods, 1);
}
static void doKey(NSWindow *w, unsigned short code, NSEventModifierFlags mods, NSString *chars) {
  NSTimeInterval ts = [[NSProcessInfo processInfo] systemUptime];
  NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:mods timestamp:ts windowNumber:w.windowNumber context:nil characters:chars charactersIgnoringModifiers:chars isARepeat:NO keyCode:code];
  NSEvent *up = [NSEvent keyEventWithType:NSEventTypeKeyUp location:NSZeroPoint modifierFlags:mods timestamp:ts+0.03 windowNumber:w.windowNumber context:nil characters:chars charactersIgnoringModifiers:chars isARepeat:NO keyCode:code];
  [w sendEvent:down];
  usleep(30000);
  [w sendEvent:up];
}
static void doScroll(NSWindow *w, NSView *wv, double x, double y, double dx, double dy) {
  NSPoint p = cssToWin(w, wv, x, y);
  CGEventRef cg = CGEventCreateScrollWheelEvent(NULL, kCGScrollEventUnitPixel, 2, (int32_t)dy, (int32_t)dx);
  NSEvent *ev = [NSEvent eventWithCGEvent:cg];
  CFRelease(cg);
  [w sendEvent:ev];
}

static void doCapPid(pid_t pid, NSString *path) {
  NSArray *list = CFBridgingRelease(CGWindowListCopyWindowInfo(kCGWindowListOptionOnScreenOnly | kCGWindowListExcludeDesktopElements, kCGNullWindowID));
  int idx = 0;
  for (NSDictionary *w in list) {
    if ([w[(id)kCGWindowOwnerPID] intValue] != pid) continue;
    if ([w[(id)kCGWindowLayer] intValue] != 0) continue;
    CGWindowID num = [w[(id)kCGWindowNumber] unsignedIntValue];
    NSDictionary *b = w[(id)kCGWindowBounds];
    logmsg([NSString stringWithFormat:@"[capwin] pid=%d win=%u bounds=%@", pid, num, b]);
    typedef CGImageRef (*Fn)(CGRect, CGWindowListOption, CGWindowID, CGWindowListOption);
    void *h = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_LAZY);
    Fn fn = (Fn)dlsym(h, "CGWindowListCreateImage");
    if (!fn) { logmsg(@"[capwin] dlsym fail"); continue; }
    CGImageRef img = fn(CGRectNull, kCGWindowListOptionIncludingWindow, num, kCGWindowImageBoundsIgnoreFraming | kCGWindowImageNominalResolution);
    if (!img) { logmsg(@"[capwin] null"); idx++; continue; }
    NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:img];
    NSData *data = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
    NSString *out = idx == 0 ? path : [NSString stringWithFormat:@"%@.%d", path, idx];
    [data writeToFile:out atomically:YES];
    logmsg([NSString stringWithFormat:@"[capwin] wrote %@ %ldx%ld %lu bytes", out, (long)CGImageGetWidth(img), (long)CGImageGetHeight(img), (unsigned long)data.length]);
    CGImageRelease(img); idx++;
  }
}

static void doShot(NSWindow *w, NSString *path) {
  CGWindowID num = (CGWindowID)w.windowNumber;
  typedef CGImageRef (*Fn)(CGRect, CGWindowListOption, CGWindowID, CGWindowListOption);
  void *h = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", RTLD_LAZY);
  Fn fn = (Fn)dlsym(h, "CGWindowListCreateImage");
  if (!fn) { logmsg(@"[shot] dlsym fail"); return; }
  CGImageRef img = fn(CGRectNull, kCGWindowListOptionIncludingWindow, num, kCGWindowImageBoundsIgnoreFraming | kCGWindowImageNominalResolution);
  if (!img) { logmsg(@"[shot] null image"); return; }
  NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithCGImage:img];
  NSData *data = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
  [data writeToFile:path atomically:YES];
  logmsg([NSString stringWithFormat:@"[shot] %ldx%ld -> %@", (long)CGImageGetWidth(img), (long)CGImageGetHeight(img), path]);
  CGImageRelease(img);
}
static void doEval(NSString *js, NSString *tag) {
  NSView *wv = webView();
  if (!wv) { logmsg(@"[js] no webview"); return; }
  [(WKWebView *)wv evaluateJavaScript:js completionHandler:^(id res, NSError *err) {
    NSString *s = err ? [NSString stringWithFormat:@"ERR %@", err] : ([res isKindOfClass:[NSString class]] ? res : [NSString stringWithFormat:@"%@", res]);
    logmsg([NSString stringWithFormat:@"[js-result:%@] %@", tag ?: @"", s]);
  }];
}

static void postKeyToPid(pid_t pid, unsigned short code, CGEventFlags flags, NSString *chars) {
  CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  CGEventRef down = CGEventCreateKeyboardEvent(src, code, true);
  CGEventRef up = CGEventCreateKeyboardEvent(src, code, false);
  CGEventSetFlags(down, flags); CGEventSetFlags(up, flags);
  CGEventPostToPid(pid, down); usleep(40000); CGEventPostToPid(pid, up);
  CFRelease(down); CFRelease(up); if (src) CFRelease(src);
}
static void postMouseToPidWin(pid_t pid, CGWindowID win, double x1, double y1, double x2, double y2, int steps) {
  CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  CGPoint p1 = CGPointMake(x1, y1), p2 = CGPointMake(x2, y2);
  CGEventRef ev;
  #define SETWIN(e) do { if (win) { CGEventSetIntegerValueField((e), kCGMouseEventWindowUnderMousePointer, win); CGEventSetIntegerValueField((e), kCGMouseEventWindowUnderMousePointerThatCanHandleThisEvent, win); } CGEventSetIntegerValueField((e), kCGMouseEventClickState, 1); } while(0)
  ev = CGEventCreateMouseEvent(src, kCGEventMouseMoved, p1, kCGMouseButtonLeft); SETWIN(ev); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(40000);
  ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseDown, p1, kCGMouseButtonLeft); SETWIN(ev); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(80000);
  for (int i=1;i<=steps;i++) {
    double t=(double)i/steps;
    CGPoint p = CGPointMake(x1+(x2-x1)*t, y1+(y2-y1)*t);
    ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseDragged, p, kCGMouseButtonLeft); SETWIN(ev); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(30000);
  }
  usleep(80000);
  ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseUp, p2, kCGMouseButtonLeft); SETWIN(ev); CGEventPostToPid(pid, ev); CFRelease(ev);
  if (src) CFRelease(src);
}
static void postMouseToPid(pid_t pid, double x1, double y1, double x2, double y2, int steps) {
  CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  CGPoint p1 = CGPointMake(x1, y1), p2 = CGPointMake(x2, y2);
  CGEventRef ev;
  ev = CGEventCreateMouseEvent(src, kCGEventMouseMoved, p1, kCGMouseButtonLeft); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(40000);
  ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseDown, p1, kCGMouseButtonLeft); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(80000);
  for (int i=1;i<=steps;i++) {
    double t=(double)i/steps;
    CGPoint p = CGPointMake(x1+(x2-x1)*t, y1+(y2-y1)*t);
    ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseDragged, p, kCGMouseButtonLeft); CGEventPostToPid(pid, ev); CFRelease(ev); usleep(30000);
  }
  usleep(80000);
  ev = CGEventCreateMouseEvent(src, kCGEventLeftMouseUp, p2, kCGMouseButtonLeft); CGEventPostToPid(pid, ev); CFRelease(ev);
  if (src) CFRelease(src);
}


static void postTypeToPid(pid_t pid, NSString *text) {
  CGEventSourceRef src = CGEventSourceCreate(kCGEventSourceStateHIDSystemState);
  for (NSUInteger i=0;i<text.length;i++) {
    unichar ch = [text characterAtIndex:i];
    CGEventRef down = CGEventCreateKeyboardEvent(src, 0, true);
    CGEventKeyboardSetUnicodeString(down, 1, &ch);
    CGEventPostToPid(pid, down); CFRelease(down); usleep(15000);
    CGEventRef up = CGEventCreateKeyboardEvent(src, 0, false);
    CGEventKeyboardSetUnicodeString(up, 1, &ch);
    CGEventPostToPid(pid, up); CFRelease(up); usleep(15000);
  }
  if (src) CFRelease(src);
}

static void processCtl(void) {
  const char *p = getenv("MONTA_CTL");
  if (!p) return;
  NSString *path = [NSString stringWithUTF8String:p];
  NSString *content = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:nil];
  if (!content) return;
  NSString *trim = [content stringByTrimmingCharactersInSet:[NSCharacterSet whitespaceAndNewlineCharacterSet]];
  if (trim.length == 0) return;
  [[NSFileManager defaultManager] removeItemAtPath:path error:nil];
  NSArray<NSString *> *parts = [trim componentsSeparatedByString:@" "];
  NSString *cmd = parts.firstObject;
  NSWindow *w = mainWin();
  NSView *wv = webView();
  gWV = wv;
  if ([cmd isEqualToString:@"state"]) {
    logmsg([NSString stringWithFormat:@"[state] %@ keyWindow=%@ mainWindow=%@ frontmost=%@ webview=%@", winInfo(w), winInfo(NSApp.keyWindow), winInfo(NSApp.mainWindow), [[NSWorkspace sharedWorkspace] frontmostApplication].localizedName, wv ? NSStringFromRect(wv.frame) : @"nil"]);
    for (NSWindow *ww in NSApp.windows) logmsg([NSString stringWithFormat:@"  appwin %@", winInfo(ww)]);
  } else if ([cmd isEqualToString:@"keyapp"] && parts.count >= 4) {
    unsigned short code = (unsigned short)[parts[1] intValue];
    NSEventModifierFlags mods = (NSEventModifierFlags)strtoul(parts[2].UTF8String, NULL, 0);
    NSString *chars = parts[3];
    NSWindow *tw = NSApp.keyWindow ?: (NSApp.modalWindow ?: w);
    NSTimeInterval ts = [[NSProcessInfo processInfo] systemUptime];
    NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:mods timestamp:ts windowNumber:tw.windowNumber context:nil characters:chars charactersIgnoringModifiers:chars isARepeat:NO keyCode:code];
    NSEvent *up = [NSEvent keyEventWithType:NSEventTypeKeyUp location:NSZeroPoint modifierFlags:mods timestamp:ts+0.03 windowNumber:tw.windowNumber context:nil characters:chars charactersIgnoringModifiers:chars isARepeat:NO keyCode:code];
    [NSApp sendEvent:down]; usleep(30000); [NSApp sendEvent:up];
    logmsg([NSString stringWithFormat:@"[keyapp] target=%@ code=%u mods=0x%lx chars=%@", winInfo(tw), code, (unsigned long)mods, chars]);
  } else if ([cmd isEqualToString:@"typeapp"] && parts.count >= 2) {
    NSArray *rest = [parts subarrayWithRange:NSMakeRange(1, parts.count-1)];
    NSString *text = [rest componentsJoinedByString:@" "];
    NSWindow *tw = NSApp.keyWindow ?: (NSApp.modalWindow ?: w);
    for (NSUInteger i=0;i<text.length;i++) {
      unichar ch = [text characterAtIndex:i];
      NSString *cs = [NSString stringWithCharacters:&ch length:1];
      NSTimeInterval ts = [[NSProcessInfo processInfo] systemUptime];
      NSEvent *down = [NSEvent keyEventWithType:NSEventTypeKeyDown location:NSZeroPoint modifierFlags:0 timestamp:ts windowNumber:tw.windowNumber context:nil characters:cs charactersIgnoringModifiers:cs isARepeat:NO keyCode:0];
      [NSApp sendEvent:down]; usleep(10000);
    }
    logmsg([NSString stringWithFormat:@"[typeapp] target=%@ text=%@", winInfo(tw), text]);
  } else if ([cmd isEqualToString:@"click"] && parts.count >= 3 && w && wv) {
    doClick(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], NO, 1);
    logmsg([NSString stringWithFormat:@"[click] %@ %@", parts[1], parts[2]]);
  } else if ([cmd isEqualToString:@"dblclick"] && parts.count >= 3 && w && wv) {
    doClick(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], NO, 1);
    usleep(50000);
    doClick(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], NO, 2);
    logmsg([NSString stringWithFormat:@"[dblclick] %@ %@", parts[1], parts[2]]);
  } else if ([cmd isEqualToString:@"rclick"] && parts.count >= 3 && w && wv) {
    doClick(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], YES, 1);
    logmsg([NSString stringWithFormat:@"[rclick] %@ %@", parts[1], parts[2]]);
  } else if ([cmd isEqualToString:@"drag"] && parts.count >= 5 && w && wv) {
    int steps = parts.count >= 6 ? [parts[5] intValue] : 12;
    doDrag(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], [parts[3] doubleValue], [parts[4] doubleValue], steps, NO);
    logmsg([NSString stringWithFormat:@"[drag] %@,%@ -> %@,%@", parts[1], parts[2], parts[3], parts[4]]);
  } else if ([cmd isEqualToString:@"rdrag"] && parts.count >= 5 && w && wv) {
    int steps = parts.count >= 6 ? [parts[5] intValue] : 12;
    doDrag(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], [parts[3] doubleValue], [parts[4] doubleValue], steps, YES);
    logmsg([NSString stringWithFormat:@"[rdrag] %@,%@ -> %@,%@", parts[1], parts[2], parts[3], parts[4]]);
  } else if ([cmd isEqualToString:@"key"] && parts.count >= 4 && w) {
    unsigned short code = (unsigned short)[parts[1] intValue];
    NSEventModifierFlags mods = (NSEventModifierFlags)strtoul(parts[2].UTF8String, NULL, 0);
    doKey(w, code, mods, parts[3]);
    logmsg([NSString stringWithFormat:@"[key] code=%u mods=0x%lx chars=%@", code, (unsigned long)mods, parts[3]]);
  } else if ([cmd isEqualToString:@"scroll"] && parts.count >= 5 && w && wv) {
    doScroll(w, wv, [parts[1] doubleValue], [parts[2] doubleValue], [parts[3] doubleValue], [parts[4] doubleValue]);
    logmsg(@"[scroll]");
  } else if ([cmd isEqualToString:@"wsnap"] && parts.count >= 2 && wv) {
    WKSnapshotConfiguration *cfg = [[WKSnapshotConfiguration alloc] init];
    NSRect wb = wv.bounds;
    cfg.rect = NSMakeRect(0, 0, wb.size.width, wb.size.height);
    cfg.afterScreenUpdates = YES;
    [(WKWebView *)wv takeSnapshotWithConfiguration:cfg completionHandler:^(NSImage *img, NSError *err) {
      logmsg([NSString stringWithFormat:@"[wsnap-cb] img=%@ size=%.0fx%.0f reps=%lu err=%@", img, img.size.width, img.size.height, (unsigned long)img.representations.count, err]);
      if (err || !img) return;
      NSBitmapImageRep *rep = [[NSBitmapImageRep alloc] initWithData:[img TIFFRepresentation]];
      NSData *d = [rep representationUsingType:NSBitmapImageFileTypePNG properties:@{}];
      [d writeToFile:parts[1] atomically:YES];
      logmsg([NSString stringWithFormat:@"[wsnap] %.0fx%.0f -> %@", img.size.width, img.size.height, parts[1]]);
    }];
  } else if ([cmd isEqualToString:@"postkey"] && parts.count >= 5) {
    pid_t pid = (pid_t)[parts[1] intValue];
    unsigned short code = (unsigned short)[parts[2] intValue];
    CGEventFlags flags = (CGEventFlags)strtoul(parts[3].UTF8String, NULL, 0);
    postKeyToPid(pid, code, flags, parts[4]);
    logmsg([NSString stringWithFormat:@"[postkey] pid=%d code=%u flags=0x%lx", pid, code, (unsigned long)flags]);
  } else if ([cmd isEqualToString:@"posttype"] && parts.count >= 3) {
    pid_t pid = (pid_t)[parts[1] intValue];
    NSArray *rest = [parts subarrayWithRange:NSMakeRange(2, parts.count-2)];
    NSString *text = [rest componentsJoinedByString:@" "];
    postTypeToPid(pid, text);
    logmsg([NSString stringWithFormat:@"[posttype] pid=%d text=%@", pid, text]);
  } else if ([cmd isEqualToString:@"pb"]) {
    NSPasteboard *pb = [NSPasteboard generalPasteboard];
    logmsg([NSString stringWithFormat:@"[pb] types=%@ string=%@", pb.types, [pb stringForType:NSPasteboardTypeString]]);
  } else if ([cmd isEqualToString:@"postmousewin"] && parts.count >= 7) {
    pid_t pid = (pid_t)[parts[1] intValue];
    CGWindowID win = (CGWindowID)[parts[2] intValue];
    int steps = parts.count >= 8 ? [parts[7] intValue] : 20;
    postMouseToPidWin(pid, win, [parts[3] doubleValue], [parts[4] doubleValue], [parts[5] doubleValue], [parts[6] doubleValue], steps);
    logmsg(@"[postmousewin]");
  } else if ([cmd isEqualToString:@"postmouse"] && parts.count >= 6) {
    pid_t pid = (pid_t)[parts[1] intValue];
    int steps = parts.count >= 7 ? [parts[6] intValue] : 20;
    postMouseToPid(pid, [parts[2] doubleValue], [parts[3] doubleValue], [parts[4] doubleValue], [parts[5] doubleValue], steps);
    logmsg(@"[postmouse]");
  } else if ([cmd isEqualToString:@"activate"] && parts.count >= 2) {
    pid_t pid = (pid_t)[parts[1] intValue];
    NSRunningApplication *app = [NSRunningApplication runningApplicationWithProcessIdentifier:pid];
    BOOL ok = [app activateWithOptions:NSApplicationActivateAllWindows | NSApplicationActivateIgnoringOtherApps];
    logmsg([NSString stringWithFormat:@"[activate] pid=%d ok=%d front=%@", pid, ok, [[NSWorkspace sharedWorkspace] frontmostApplication].localizedName]);
  } else if ([cmd isEqualToString:@"level"] && parts.count >= 2 && w) {
    [w setLevel:[parts[1] intValue]];
    [w orderFrontRegardless];
    logmsg([NSString stringWithFormat:@"[level] %d %@", [parts[1] intValue], winInfo(w)]);
  } else if ([cmd isEqualToString:@"capwin"] && parts.count >= 3) {
    doCapPid((pid_t)[parts[1] intValue], parts[2]);
  } else if ([cmd isEqualToString:@"shot"] && parts.count >= 2 && w) {
    doShot(w, parts[1]);
  } else if ([cmd isEqualToString:@"frame"] && parts.count >= 5 && w) {
    // setFrame x y w h in Cocoa screen coords (bottom-left)
    [w setFrame:NSMakeRect([parts[1] doubleValue], [parts[2] doubleValue], [parts[3] doubleValue], [parts[4] doubleValue]) display:YES];
    logmsg([NSString stringWithFormat:@"[frame] %@", winInfo(w)]);
  } else if ([cmd isEqualToString:@"js"] && parts.count >= 2) {
    NSString *file = parts.count > 1 ? parts[1] : nil;
    NSString *js = [NSString stringWithContentsOfFile:file encoding:NSUTF8StringEncoding error:nil];
    NSString *tag = parts.count > 2 ? parts[2] : file.lastPathComponent;
    doEval(js, tag);
  } else {
    logmsg([NSString stringWithFormat:@"[unknown] %@", trim]);
  }
}
__attribute__((constructor)) static void init(void) {
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)(1.0 * NSEC_PER_SEC)), dispatch_get_main_queue(), ^{
    logmsg(@"[init] gui driver ready");
    [NSTimer scheduledTimerWithTimeInterval:0.12 repeats:YES block:^(NSTimer *t){ processCtl(); }];
  });
}
