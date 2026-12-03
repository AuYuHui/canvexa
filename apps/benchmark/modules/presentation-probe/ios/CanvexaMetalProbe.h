#import <UIKit/UIKit.h>

NS_ASSUME_NONNULL_BEGIN

@interface CanvexaMetalProbe : NSObject
+ (NSString *)armInView:(UIView *)view requestId:(NSInteger)requestId NS_SWIFT_NAME(arm(in:requestId:));
+ (nullable NSDictionary<NSString *, NSNumber *> *)sampleInView:(UIView *)view requestId:(NSInteger)requestId
    NS_SWIFT_NAME(sample(in:requestId:));
+ (NSString *)armReplayInView:(UIView *)view NS_SWIFT_NAME(armReplay(in:));
+ (nullable NSDictionary<NSString *, id> *)finishReplayInView:(UIView *)view NS_SWIFT_NAME(finishReplay(in:));
@end

NS_ASSUME_NONNULL_END
