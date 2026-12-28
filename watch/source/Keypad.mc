import Toybox.Graphics;
import Toybox.Lang;

// The 47 mm and 51 mm AMOLED models share a round 454 × 454 display.
// Use the same centres for drawing and hit testing, including the bottom row.
const MINT = 0x81E7BA;
const DELETE_KEY = 9;
const ZERO_KEY = 10;
const SEND_KEY = 11;

function keyX(index as Number) as Number {
    return 125 + (index % 3) * 102;
}

function keyY(index as Number) as Number {
    return 144 + (index / 3) * 75;
}

function keyAt(x as Number, y as Number) as Number {
    for (var i = 0; i < 12; ++i) {
        var dx = (x - keyX(i)).abs();
        var dy = (y - keyY(i)).abs();
        if (dx <= 47 && dy <= 33) { return i; }
    }
    return -1;
}

function keyDigit(index as Number) as String {
    return index == ZERO_KEY ? "0" : (index + 1).toString();
}

function drawKeypad(dc as Graphics.Dc, digits as String, focus as Number) as Void {
    var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
    var ready = digits.length() == 8;
    dc.setColor(MINT, Graphics.COLOR_TRANSPARENT);
    dc.drawText(227, 39, Graphics.FONT_XTINY, "WATCH CODE", center);
    for (var i = 0; i < 8; ++i) {
        var x = 113 + 30 * i + (i >= 4 ? 18 : 0);
        if (i < digits.length()) {
            dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, 81, Graphics.FONT_SMALL, digits.substring(i, i + 1) as String, center);
        } else {
            dc.setColor(i == digits.length() ? MINT : 0x626971, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(x - 9, 80, 18, 4, 2);
        }
    }

    for (var index = 0; index < 12; ++index) {
        var cx = keyX(index);
        var cy = keyY(index);
        var active = index == SEND_KEY && ready;
        var disabled = (index == SEND_KEY && !ready) || (index == DELETE_KEY && digits.length() == 0);
        dc.setColor(active ? MINT : (disabled ? 0x15181B : 0x282D32), Graphics.COLOR_TRANSPARENT);
        dc.fillRoundedRectangle(cx - 47, cy - 33, 94, 66, 31);
        dc.setPenWidth(4);
        if (index == focus && !ready) {
            dc.setColor(MINT, Graphics.COLOR_TRANSPARENT);
            dc.drawRoundedRectangle(cx - 45, cy - 31, 90, 62, 29);
        }
        dc.setColor(active ? Graphics.COLOR_BLACK : (disabled ? 0x737A80 : Graphics.COLOR_WHITE), Graphics.COLOR_TRANSPARENT);
        if (index == SEND_KEY) {
            dc.setPenWidth(6);
            dc.drawLine(cx - 15, cy, cx - 5, cy + 10);
            dc.drawLine(cx - 5, cy + 10, cx + 16, cy - 12);
        } else if (index == DELETE_KEY) {
            dc.drawLine(cx - 18, cy, cx - 7, cy - 12);
            dc.drawLine(cx - 18, cy, cx - 7, cy + 12);
            dc.drawLine(cx - 7, cy - 12, cx + 16, cy - 12);
            dc.drawLine(cx - 7, cy + 12, cx + 16, cy + 12);
            dc.drawLine(cx + 16, cy - 12, cx + 16, cy + 12);
            dc.drawLine(cx, cy - 5, cx + 9, cy + 5);
            dc.drawLine(cx, cy + 5, cx + 9, cy - 5);
        } else {
            dc.drawText(cx, cy, Graphics.FONT_MEDIUM, keyDigit(index), center);
        }
    }
    dc.setPenWidth(1);
}
