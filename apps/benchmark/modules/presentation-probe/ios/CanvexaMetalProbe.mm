#import "CanvexaMetalProbe.h"
#import <QuartzCore/CAMetalLayer.h>
#import <Metal/Metal.h>
#import <TargetConditionals.h>

#include <array>
#include <atomic>
#include <memory>
#include <optional>
#include <utility>
#include <vector>
#include "webgpu/webgpu_cpp.h"

namespace {

constexpr size_t maxFrames = 6;
constexpr double probeSeconds = 0.75;
constexpr uint32_t markerGrid = 128;
constexpr uint32_t markerExtent = 18;
constexpr size_t maxReplayFrames = 8192;
constexpr double maxReplaySeconds = 27;

struct ReplayDrawable {
  double acquired = 0;
  std::atomic<double> presented{-1};
};

struct ReplayCapture {
  double armed = CACurrentMediaTime();
  size_t count = 0;
  bool overflow = false;
  bool surfaceChanged = false;
  std::array<ReplayDrawable, maxReplayFrames> drawables;
};

struct Capture {
  NSInteger request;
  uint64_t surface;
  uint64_t gpu;
  NSUInteger drawable;
  double acquired;
  std::atomic<double> presented{-1};
  wgpu::Buffer pixels;
  uint32_t width;
  uint32_t height;
  uint32_t bytesPerRow;
  size_t size;
  std::atomic<bool> mapped{false};
  std::optional<std::array<uint16_t, 4>> marker;
  double readbackMs = 0;

  Capture(NSInteger request, uint64_t surface, NSUInteger drawable)
      : request(request), surface(surface), gpu(0), drawable(drawable),
        acquired(CACurrentMediaTime()) {}
};

// Runs on the main queue after the Dawn callback reports that the buffer is mapped.
void decodeMarker(Capture &capture) {
  if (!capture.mapped.load(std::memory_order_acquire) || !capture.pixels) return;
  const auto *bytes = static_cast<const uint8_t *>(capture.pixels.GetConstMappedRange(0, capture.size));
  std::array<uint16_t, 4> words{};
  if (bytes) {
    for (int cell = 0; cell < 64; ++cell) {
      const uint32_t x = capture.width * (3 + 2 * (cell % 8)) / markerGrid;
      const uint32_t y = capture.height * (3 + 2 * (cell / 8)) / markerGrid;
      const auto *rgba = bytes + y * capture.bytesPerRow + x * 4;
      if (rgba[0] + rgba[1] + rgba[2] < 3 * 128) words[cell / 16] |= 1u << (cell % 16);
    }
  }
  capture.pixels.Unmap();
  capture.pixels = nullptr;
  if (words[0] == 0xb149 && words[3] == capture.request) capture.marker = words;
}

} // namespace

@interface CanvexaDrawableLayer : CAMetalLayer
- (void)surfaceChanged;
- (NSString *)arm:(NSInteger)request;
- (void)expire:(NSInteger)request;
- (std::shared_ptr<Capture>)takeCaptureOnGpu:(uint64_t)gpu;
- (NSDictionary<NSString *, NSNumber *> *)sample:(NSInteger)request;
- (NSString *)armReplay;
- (NSDictionary<NSString *, id> *)finishReplay;
@end

@implementation CanvexaDrawableLayer {
  uint64_t _surface;
  NSInteger _request;
  double _expires;
  std::shared_ptr<Capture> _current;
  std::vector<std::shared_ptr<Capture>> _captures;
  std::shared_ptr<ReplayCapture> _replay;
#if TARGET_OS_SIMULATOR
  NSUInteger _simulatorDrawable;
#endif
}

- (void)surfaceChanged {
  std::vector<std::shared_ptr<Capture>> retired;
  @synchronized(self) {
    ++_surface;
    _current.reset();
    retired.swap(_captures);
    _request = 0;
    if (_replay) _replay->surfaceChanged = true;
  }
}

- (NSString *)arm:(NSInteger)request {
  std::vector<std::shared_ptr<Capture>> retired;
  @synchronized(self) {
    if (_surface == 0) return @"surface-not-configured";
    if (request <= 0 || request > UINT16_MAX) return @"invalid-request";
    _request = request;
    _expires = CACurrentMediaTime() + probeSeconds;
    _current.reset();
    retired.swap(_captures);
  }
  __weak CanvexaDrawableLayer *layer = self;
  dispatch_after(dispatch_time(DISPATCH_TIME_NOW, (int64_t)((probeSeconds + 0.05) * NSEC_PER_SEC)),
                 dispatch_get_main_queue(), ^{ [layer expire:request]; });
  return @"armed";
}

- (NSString *)armReplay {
  @synchronized(self) {
    if (_surface == 0) return @"surface-not-configured";
    if (_replay) return @"replay-already-armed";
    _replay = std::make_shared<ReplayCapture>();
    return @"armed";
  }
}

- (NSDictionary<NSString *, id> *)finishReplay {
  std::shared_ptr<ReplayCapture> replay;
  double finished;
  @synchronized(self) {
    replay = std::exchange(_replay, nullptr);
    finished = CACurrentMediaTime();
  }
  if (!replay) return nil;
  NSMutableArray<NSArray<NSNumber *> *> *samples = [NSMutableArray arrayWithCapacity:replay->count];
  for (size_t i = 0; i < replay->count; ++i) {
    const auto &drawable = replay->drawables[i];
    [samples addObject:@[@(drawable.acquired), @(drawable.presented.load(std::memory_order_acquire))]];
  }
  return @{@"armed": @(replay->armed), @"finished": @(finished),
           @"overflow": @(replay->overflow), @"surfaceChanged": @(replay->surfaceChanged), @"samples": samples};
}

- (void)expire:(NSInteger)request {
  std::vector<std::shared_ptr<Capture>> retired;
  @synchronized(self) {
    if (_request != request || CACurrentMediaTime() < _expires) return;
    _request = 0;
    _current.reset();
    retired.swap(_captures);
  }
}

- (id<CAMetalDrawable>)nextDrawable {
  id<CAMetalDrawable> drawable = [super nextDrawable];
  @synchronized(self) {
    if (drawable && _replay && !_replay->surfaceChanged) {
      const double acquired = CACurrentMediaTime();
      if (acquired - _replay->armed < maxReplaySeconds) {
        if (_replay->count == maxReplayFrames) _replay->overflow = true;
        else {
          const auto replay = _replay;
          const size_t index = replay->count++;
          replay->drawables[index].acquired = acquired;
#if !TARGET_OS_SIMULATOR
          [drawable addPresentedHandler:^(id<MTLDrawable> displayed) {
            replay->drawables[index].presented.store(displayed.presentedTime, std::memory_order_release);
          }];
#endif
        }
      }
    }
    _current.reset();
    if (!drawable || !_request || CACurrentMediaTime() >= _expires || _captures.size() >= maxFrames) {
      return drawable;
    }
    // The simulator SDK omits Metal's presentation callback and drawableID.
#if TARGET_OS_SIMULATOR
    const auto capture = std::make_shared<Capture>(_request, _surface, ++_simulatorDrawable);
#else
    const auto capture = std::make_shared<Capture>(_request, _surface, drawable.drawableID);
    [drawable addPresentedHandler:^(id<MTLDrawable> displayed) {
      capture->presented.store(displayed.presentedTime, std::memory_order_release);
    }];
#endif
    // Hold the record only. The swapchain owns the drawable itself.
    _current = capture;
  }
  return drawable;
}

- (std::shared_ptr<Capture>)takeCaptureOnGpu:(uint64_t)gpu {
  @synchronized(self) {
    auto capture = std::exchange(_current, nullptr);
    if (!capture || !gpu || capture->request != _request || capture->surface != _surface
        || CACurrentMediaTime() >= _expires || _captures.size() >= maxFrames) return nullptr;
    capture->gpu = gpu;
    _captures.push_back(capture);
    return capture;
  }
}

- (NSDictionary<NSString *, NSNumber *> *)sample:(NSInteger)request {
  std::vector<std::shared_ptr<Capture>> captures;
  uint64_t surface;
  @synchronized(self) {
    if (_request != request || CACurrentMediaTime() >= _expires) return nil;
    captures = _captures;
    surface = _surface;
  }
  NSDictionary<NSString *, NSNumber *> *best = nil;
  for (const auto &capture : captures) {
    decodeMarker(*capture);
    if (!capture->marker) continue;
    const auto &marker = *capture->marker;
    const double presentedTime = capture->presented.load(std::memory_order_acquire);
    best = @{
      @"requestId": @(request), @"documentGeneration": @(marker[1]), @"sceneRevision": @(marker[2]),
      @"drawableId": @(capture->drawable), @"surfaceGeneration": @(capture->surface), @"gpuGeneration": @(capture->gpu),
      @"acquiredTime": @(capture->acquired), @"presentedTime": @(presentedTime > 0 ? presentedTime : 0),
      @"presentationCallback": @(presentedTime >= 0), @"readbackMs": @(capture->readbackMs)
    };
    if (presentedTime > 0) break;
  }
  @synchronized(self) {
    return _request == request && _surface == surface && CACurrentMediaTime() < _expires ? best : nil;
  }
}

@end

static CanvexaDrawableLayer *probeLayer(CALayer *layer) {
  if ([layer isKindOfClass:CanvexaDrawableLayer.class]) return (CanvexaDrawableLayer *)layer;
  for (CALayer *child in layer.sublayers) {
    if (auto *probe = probeLayer(child)) return probe;
  }
  return nil;
}

@implementation CanvexaMetalProbe

+ (NSString *)armInView:(UIView *)view requestId:(NSInteger)requestId {
  return [probeLayer(view.layer) arm:requestId] ?: @"probe-layer-unavailable";
}

+ (NSDictionary<NSString *, NSNumber *> *)sampleInView:(UIView *)view requestId:(NSInteger)requestId {
  return [probeLayer(view.layer) sample:requestId];
}

+ (NSString *)armReplayInView:(UIView *)view {
  return [probeLayer(view.layer) armReplay] ?: @"probe-layer-unavailable";
}

+ (NSDictionary<NSString *, id> *)finishReplayInView:(UIView *)view {
  return [probeLayer(view.layer) finishReplay];
}

@end

extern "C" CAMetalLayer *CanvexaCreateProbeLayer() {
  return [CanvexaDrawableLayer layer];
}

extern "C" void CanvexaProbeSurfaceChanged(void *handle) {
  id layer = (__bridge id)handle;
  if ([layer isKindOfClass:CanvexaDrawableLayer.class]) [(CanvexaDrawableLayer *)layer surfaceChanged];
}

extern "C" void CanvexaCopyDrawableTexture(void *handle, WGPUDevice rawDevice, WGPUTexture rawTexture,
                                            uint64_t gpuGeneration) {
  id layer = (__bridge id)handle;
  if (![layer isKindOfClass:CanvexaDrawableLayer.class]) return;
  auto capture = [(CanvexaDrawableLayer *)layer takeCaptureOnGpu:gpuGeneration];
  if (!capture) return;

  const wgpu::Device device(rawDevice);
  const wgpu::Texture texture(rawTexture);
  if (!(texture.GetUsage() & wgpu::TextureUsage::CopySrc)) return;
  const auto format = texture.GetFormat();
  if (format != wgpu::TextureFormat::BGRA8Unorm && format != wgpu::TextureFormat::RGBA8Unorm
      && format != wgpu::TextureFormat::BGRA8UnormSrgb && format != wgpu::TextureFormat::RGBA8UnormSrgb) return;
  const uint32_t width = texture.GetWidth(), height = texture.GetHeight();
  if (width < markerGrid || height < markerGrid || width > 8192 || height > 8192) return;

  const uint32_t copyWidth = (width * markerExtent + markerGrid - 1) / markerGrid;
  const uint32_t copyHeight = (height * markerExtent + markerGrid - 1) / markerGrid;
  const uint32_t bytesPerRow = (copyWidth * 4 + 255) & ~255u;
  const size_t size = bytesPerRow * copyHeight;
  wgpu::BufferDescriptor bufferDesc;
  bufferDesc.size = size;
  bufferDesc.usage = wgpu::BufferUsage::MapRead | wgpu::BufferUsage::CopyDst;
  const auto buffer = device.CreateBuffer(&bufferDesc);
  const auto encoder = device.CreateCommandEncoder();
  if (!buffer || !encoder) return;

  wgpu::TexelCopyTextureInfo source;
  source.texture = texture;
  wgpu::TexelCopyBufferInfo destination;
  destination.buffer = buffer;
  destination.layout.bytesPerRow = bytesPerRow;
  destination.layout.rowsPerImage = copyHeight;
  const wgpu::Extent3D region{copyWidth, copyHeight, 1};
  encoder.CopyTextureToBuffer(&source, &destination, &region);
  const auto commands = encoder.Finish();
  if (!commands) return;
  // The copy follows the Graphite replay on the same Dawn queue and precedes Present.
  device.GetQueue().Submit(1, &commands);
  capture->pixels = buffer;
  capture->width = width;
  capture->height = height;
  capture->bytesPerRow = bytesPerRow;
  capture->size = size;
  buffer.MapAsync(wgpu::MapMode::Read, 0, size, wgpu::CallbackMode::AllowSpontaneous,
      [capture](wgpu::MapAsyncStatus status, wgpu::StringView) {
        if (status != wgpu::MapAsyncStatus::Success) return;
        capture->readbackMs = (CACurrentMediaTime() - capture->acquired) * 1000;
        capture->mapped.store(true, std::memory_order_release);
      });
}
