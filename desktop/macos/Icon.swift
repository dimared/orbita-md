import AppKit
import Foundation

let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let size = base * scale
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
        NSGraphicsContext.saveGraphicsState()
        let context = NSGraphicsContext(bitmapImageRep: bitmap)!
        NSGraphicsContext.current = context
        context.cgContext.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
        let tile = NSBezierPath(roundedRect: NSRect(x: 72, y: 72, width: 880, height: 880), xRadius: 196, yRadius: 196)
        let shadow = NSShadow()
        shadow.shadowColor = NSColor.black.withAlphaComponent(0.18)
        shadow.shadowBlurRadius = 22
        shadow.shadowOffset = NSSize(width: 0, height: -9)
        NSGraphicsContext.saveGraphicsState()
        shadow.set()
        NSColor(srgbRed: 0.9, green: 0.596, blue: 0.314, alpha: 1).setFill()
        tile.fill()
        NSGraphicsContext.restoreGraphicsState()
        NSColor(srgbRed: 0.129, green: 0.09, blue: 0.059, alpha: 1).set()
        for angle: CGFloat in [0, -60, 60] {
            let orbit = NSBezierPath(ovalIn: NSRect(x: 195.75, y: 380, width: 632.5, height: 264))
            var transform = AffineTransform(translationByX: 512, byY: 512)
            transform.rotate(byDegrees: angle)
            transform.translate(x: -512, y: -512)
            orbit.transform(using: transform)
            orbit.lineWidth = 41.25
            orbit.stroke()
        }
        NSBezierPath(ovalIn: NSRect(x: 437.75, y: 437.75, width: 148.5, height: 148.5)).fill()
        NSBezierPath(ovalIn: NSRect(x: 624.75, y: 740.525, width: 90.75, height: 90.75)).fill()
        NSGraphicsContext.restoreGraphicsState()
        let suffix = scale == 2 ? "@2x" : ""
        try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent("icon_\(base)x\(base)\(suffix).png"))
    }
}
