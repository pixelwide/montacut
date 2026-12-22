#import <Foundation/Foundation.h>
#import <AVFoundation/AVFoundation.h>
#import <CoreGraphics/CoreGraphics.h>
#import <CoreMedia/CoreMedia.h>
#include <stdint.h>
#include <stdlib.h>
#include <dispatch/dispatch.h>

@interface MTCAVEntry : NSObject
@property (nonatomic, strong) AVAssetImageGenerator *generator;
@property (nonatomic, strong) NSLock *lock;
@property (nonatomic) BOOL warmed;
@end
@implementation MTCAVEntry
@end

static NSMutableDictionary<NSString *, MTCAVEntry *> *g_entries = nil;
static NSLock *g_map_lock = nil;

static void mtc_av_init(void) {
    static dispatch_once_t once;
    dispatch_once(&once, ^{
        g_entries = [NSMutableDictionary dictionary];
        g_map_lock = [[NSLock alloc] init];
    });
}

static MTCAVEntry *mtc_av_entry(NSString *path) {
    mtc_av_init();
    [g_map_lock lock];
    MTCAVEntry *entry = g_entries[path];
    if (entry == nil) {
        AVURLAsset *asset = [AVURLAsset URLAssetWithURL:[NSURL fileURLWithPath:path] options:nil];
        AVAssetImageGenerator *gen = [[AVAssetImageGenerator alloc] initWithAsset:asset];
        gen.appliesPreferredTrackTransform = YES;
        gen.requestedTimeToleranceBefore = kCMTimeZero;
        gen.requestedTimeToleranceAfter = kCMTimeZero;
        entry = [[MTCAVEntry alloc] init];
        entry.generator = gen;
        entry.lock = [[NSLock alloc] init];
        if (g_entries.count >= 96) {
            [g_entries removeAllObjects];
        }
        g_entries[path] = entry;
    }
    [g_map_lock unlock];
    return entry;
}

static CGImageRef mtc_av_copy(MTCAVEntry *entry, double seconds) {
    [entry.lock lock];
    CMTime time = CMTimeMakeWithSeconds(seconds, 600);
    NSError *err = nil;
    CGImageRef img = [entry.generator copyCGImageAtTime:time actualTime:NULL error:&err];
    [entry.lock unlock];
    return img;
}

int montacut_av_warm(const char *path_c) {
    @autoreleasepool {
        if (path_c == NULL) return -1;
        NSString *path = [NSString stringWithUTF8String:path_c];
        if (path == nil) return -1;
        MTCAVEntry *entry = mtc_av_entry(path);
        if (entry.warmed) return 0;
        CGImageRef img = mtc_av_copy(entry, 0.0);
        if (img == NULL) return -1;
        CGImageRelease(img);
        entry.warmed = YES;
        return 0;
    }
}

int montacut_av_extract_rgb(const char *path_c, double seconds, uint32_t target_w,
                            uint32_t target_h, uint8_t *out_rgb, size_t out_cap) {
    @autoreleasepool {
        if (path_c == NULL || out_rgb == NULL || target_w == 0 || target_h == 0) return -1;
        size_t needed = (size_t)target_w * (size_t)target_h * 3;
        if (out_cap < needed) return -2;
        NSString *path = [NSString stringWithUTF8String:path_c];
        if (path == nil) return -1;
        MTCAVEntry *entry = mtc_av_entry(path);
        CGImageRef img = mtc_av_copy(entry, seconds);
        if (img == NULL) return -3;
        size_t rgba_bytes = (size_t)target_w * (size_t)target_h * 4;
        uint8_t *rgba = (uint8_t *)malloc(rgba_bytes);
        if (rgba == NULL) {
            CGImageRelease(img);
            return -4;
        }
        CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
        CGContextRef ctx = CGBitmapContextCreate(
            rgba, target_w, target_h, 8, (size_t)target_w * 4, cs,
            kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big);
        CGColorSpaceRelease(cs);
        if (ctx == NULL) {
            free(rgba);
            CGImageRelease(img);
            return -5;
        }
        CGContextSetInterpolationQuality(ctx, kCGInterpolationMedium);
        CGContextDrawImage(ctx, CGRectMake(0, 0, target_w, target_h), img);
        CGContextRelease(ctx);
        CGImageRelease(img);
        size_t pixels = (size_t)target_w * (size_t)target_h;
        for (size_t i = 0; i < pixels; i++) {
            out_rgb[i * 3 + 0] = rgba[i * 4 + 0];
            out_rgb[i * 3 + 1] = rgba[i * 4 + 1];
            out_rgb[i * 3 + 2] = rgba[i * 4 + 2];
        }
        free(rgba);
        return 0;
    }
}
