#import <Cocoa/Cocoa.h>

// 冒烟测试检查实际安装包中的网页视图，避免窗口未激活时只响应第二次按下。
bool qingyin_ball_accepts_first_mouse(void *handle) {
    NSWindow *window = (__bridge NSWindow *)handle;
    NSView *content = window.contentView;
    NSPoint point = NSMakePoint(NSMidX(content.frame), NSMidY(content.frame));
    for (NSView *view = [content hitTest:point]; view; view = view.superview) {
        if ([view isKindOfClass:NSClassFromString(@"WKWebView")]) {
            return [view acceptsFirstMouse:nil];
        }
    }
    return false;
}

// 使用同一套屏幕逻辑坐标，跨不同缩放比例的显示器时仍以按下位置为锚点。
void qingyin_drag_ball(void *handle, double x, double y) {
    if ((NSEvent.pressedMouseButtons & 1) == 0) return;
    NSWindow *window = (__bridge NSWindow *)handle;
    NSPoint mouse = NSEvent.mouseLocation;
    NSScreen *target = window.screen ?: NSScreen.mainScreen;
    for (NSScreen *screen in NSScreen.screens) {
        if (NSPointInRect(mouse, screen.frame)) {
            target = screen;
            break;
        }
    }
    if (!target) return;
    NSRect area = target.visibleFrame;
    NSSize size = window.frame.size;
    // 网页原点在左上角，AppKit 窗口原点在左下角。工作区已扣除菜单栏和程序坞。
    NSPoint origin = NSMakePoint(
        MAX(NSMinX(area), MIN(round(mouse.x - x), NSMaxX(area) - size.width)),
        MAX(NSMinY(area), MIN(round(mouse.y + y - size.height), NSMaxY(area) - size.height))
    );
    if (!NSEqualPoints(window.frame.origin, origin)) [window setFrameOrigin:origin];
}

void qingyin_monitor(void (*callback)(int, bool)) {
    NSNotificationCenter *workspace = [[NSWorkspace sharedWorkspace] notificationCenter];
    NSArray *names = @[NSWorkspaceWillSleepNotification, NSWorkspaceDidWakeNotification,
                       NSWorkspaceScreensDidSleepNotification, NSWorkspaceScreensDidWakeNotification,
                       NSWorkspaceSessionDidResignActiveNotification, NSWorkspaceSessionDidBecomeActiveNotification];
    for (NSUInteger i = 0; i < names.count; i++) {
        int kind = i >= 4 ? 3 : (int)(i / 2);
        bool blocked = i % 2 == 0;
        [workspace addObserverForName:names[i] object:nil queue:[NSOperationQueue mainQueue]
                          usingBlock:^(NSNotification *note) { (void)note; callback(kind, blocked); }];
    }
    NSDistributedNotificationCenter *center = [NSDistributedNotificationCenter defaultCenter];
    [center addObserverForName:@"com.apple.screenIsLocked" object:nil queue:[NSOperationQueue mainQueue]
                   usingBlock:^(NSNotification *note) { (void)note; callback(2, true); }];
    [center addObserverForName:@"com.apple.screenIsUnlocked" object:nil queue:[NSOperationQueue mainQueue]
                   usingBlock:^(NSNotification *note) { (void)note; callback(2, false); }];
}
