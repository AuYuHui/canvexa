"""Create deterministic GIF, WebP and first-frame posters for the media fixture."""

from pathlib import Path

from PIL import Image, ImageDraw


def frames(colors):
    result = []
    for index, color in enumerate(colors):
        image = Image.new('RGBA', (96, 72), (0, 0, 0, 0))
        draw = ImageDraw.Draw(image)
        draw.rectangle((10, 9, 85, 62), fill=color)
        draw.rectangle((17 + index * 16, 16, 30 + index * 16, 53), fill='#e7f2ff')
        draw.rectangle((64, 24 + index * 5, 79, 27 + index * 5), fill='#223042')
        result.append(image)
    return result


def main():
    directory = Path(__file__).resolve().parents[1] / 'assets/media'
    gif = frames(('#ed705a', '#4361ef', '#f2ca58'))
    webp = frames(('#8f55d4', '#39b98b', '#ff9555'))
    gif[0].save(directory / 'canvas-loop.gif', save_all=True, append_images=gif[1:], duration=[260, 440, 620], loop=0, disposal=2)
    webp[0].save(directory / 'canvas-repeat.webp', save_all=True, append_images=webp[1:], duration=[600, 800, 1100], loop=2, lossless=True)
    gif[0].save(directory / 'canvas-gif-poster.png')
    webp[0].save(directory / 'canvas-webp-poster.png')


if __name__ == '__main__':
    main()
