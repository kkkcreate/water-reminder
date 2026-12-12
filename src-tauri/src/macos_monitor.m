#import <Cocoa/Cocoa.h>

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
