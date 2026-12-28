import Toybox.Application;
import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.PersistedContent;
import Toybox.System;
import Toybox.WatchUi;

class WorkoutSplit extends Application.AppBase {
    function initialize() {
        AppBase.initialize();
    }

    function getInitialView() as [WatchUi.Views] or [WatchUi.Views, WatchUi.InputDelegates] {
        var view = new WorkoutView();
        return [view, new WorkoutDelegate(view)];
    }
}

function watchCode(text as String) as String? {
    // Accept the same two groups of four that are displayed on the phone.
    var code = text;
    if (text.length() == 9 && " ".equals(text.substring(4, 5))) {
        code = (text.substring(0, 4) as String) + (text.substring(5, 9) as String);
    }
    if (code.length() != 8) { return null; }
    for (var i = 0; i < 8; ++i) {
        var digit = code.substring(i, i + 1);
        if (digit == null || "0123456789".find(digit) == null) { return null; }
    }
    return code;
}

function workoutName(name as String?) as String? {
    if (name != null && (name.equals("Push A KG") || name.equals("Pull A KG") ||
            name.equals("Push B KG") || name.equals("Pull B KG"))) {
        return name.substring(0, 6);
    }
    return null;
}

class WorkoutView extends WatchUi.View {
    var busy as Boolean = false;
    var checkStrength as Boolean = false;
    private var legacyCode as String?;
    var entering as Boolean = true;
    var digits as String = "";
    var focus as Number = -1;
    var title as String = "";
    var hint as String = "";

    function initialize() {
        View.initialize();
    }

    function onUpdate(dc as Graphics.Dc) as Void {
        var x = dc.getWidth() / 2;
        var h = dc.getHeight();
        var center = Graphics.TEXT_JUSTIFY_CENTER | Graphics.TEXT_JUSTIFY_VCENTER;
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_BLACK);
        dc.clear();
        dc.setAntiAlias(true);
        if (entering) {
            drawKeypad(dc, digits, focus);
            return;
        }
        dc.setColor(MINT, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, h * 20 / 100, Graphics.FONT_XTINY, "WORKOUT SPLIT", center);
        dc.setColor(Graphics.COLOR_WHITE, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, h * 39 / 100, Graphics.FONT_MEDIUM, title, center);
        dc.setColor(0xCCCCCC, Graphics.COLOR_TRANSPARENT);
        dc.drawText(x, h * 52 / 100, Graphics.FONT_XTINY, hint, center);
        if (!busy) {
            dc.setColor(MINT, Graphics.COLOR_TRANSPARENT);
            dc.fillRoundedRectangle(x / 2, h * 65 / 100, x, h * 15 / 100, h * 7 / 100);
            dc.setColor(Graphics.COLOR_BLACK, Graphics.COLOR_TRANSPARENT);
            dc.drawText(x, h * 72 / 100, Graphics.FONT_SMALL, checkStrength ? "Done" : "Retry", center);
        }
    }

    function move(direction as Number) as Void {
        if (!entering || digits.length() == 8) { return; }
        // Scroll through 1...9, 0. BACK erases and START confirms a full code.
        var position = focus == ZERO_KEY ? 9 : focus;
        if (position == -1) { position = direction > 0 ? 9 : 0; }
        position = (position + direction + 10) % 10;
        focus = position == 9 ? ZERO_KEY : position;
        WatchUi.requestUpdate();
    }

    function choose(index as Number) as Void {
        if (!entering || index < 0 || index > SEND_KEY) { return; }
        var length = digits.length();
        if (index == SEND_KEY) {
            if (length == 8) { sync(digits); }
            return;
        }
        if (index == DELETE_KEY) {
            if (length == 0) { return; }
            digits = digits.substring(0, length - 1) as String;
        } else if (length < 8) {
            digits += keyDigit(index);
        }
        WatchUi.requestUpdate();
    }

    function statusAction() as Void {
        if (busy) { return; }
        if (checkStrength) {
            System.exit();
        } else {
            entering = true;
            focus = -1;
            WatchUi.requestUpdate();
        }
    }

    function showStatus(primary as String, secondary as String) as Void {
        entering = false;
        digits = "";
        title = primary;
        hint = secondary;
        WatchUi.requestUpdate();
    }

    function sync(text as String) as Void {
        if (busy || checkStrength) { return; }
        var code = watchCode(text);
        if (code == null) {
            showStatus("Use 8 digits", "See your phone");
            return;
        }
        busy = true;
        showStatus("Syncing", "Keep phone nearby");
        legacyCode = code;
        download("/watch/workout.fit", code);
    }

    function download(path as String, code as String) as Void {
        try {
            Communications.makeWebRequest(RELAY + path, null, {
                :method => Communications.HTTP_REQUEST_METHOD_GET,
                :headers => { "Authorization" => "Bearer " + code },
                :responseType => Communications.HTTP_RESPONSE_CONTENT_TYPE_FIT
            }, method(:received));
        } catch (error) {
            legacyCode = null;
            busy = false;
            showStatus("Offline", "Open Garmin Connect");
        }
    }

    function received(status as Number, data as Dictionary or String or PersistedContent.Iterator or Null) as Void {
        if (!busy) { return; }
        // A watch updated before its relay can still fetch the original Push A.
        var fallback = legacyCode;
        legacyCode = null;
        if ((status == 404 || status == 405) && fallback != null) {
            download("/watch/push-a.fit", fallback);
            return;
        }
        busy = false;
        if (status == 200) {
            // Check Strength before attempting another import, even if an
            // empty iterator makes it impossible to confirm the result.
            checkStrength = true;
            if (data instanceof PersistedContent.Iterator) {
                var item = data.next();
                if (item instanceof PersistedContent.Workout) {
                    var name = workoutName(item.getName());
                    if (name != null) {
                        showStatus(name + " saved", "Open Strength");
                        return;
                    }
                }
            }
            showStatus("Check Strength", "Import unconfirmed");
        } else if (status == Communications.STORAGE_FULL) {
            showStatus("Storage full", "Check watch storage");
        } else if (status == 401) {
            showStatus("Check code", "Or resend on phone");
        } else if (status == 404 || status == 405) {
            showStatus("Update relay", "Check the phone app");
        } else {
            showStatus("Sync failed", "Check Connect (" + status.toString() + ")");
        }
    }
}

// InputDelegate keeps a screen tap distinct from START. BehaviorDelegate maps
// both to onSelect on this device and would lose the tapped coordinates.
class WorkoutDelegate extends WatchUi.InputDelegate {
    private var view as WorkoutView;

    function initialize(v as WorkoutView) {
        InputDelegate.initialize();
        view = v;
    }

    function onKey(event as WatchUi.KeyEvent) as Boolean {
        var key = event.getKey();
        if (key == WatchUi.KEY_ESC) {
            if (view.entering && view.digits.length() > 0) {
                view.choose(DELETE_KEY);
            } else {
                System.exit();
            }
            return true;
        }
        if (key == WatchUi.KEY_ENTER) {
            if (!view.entering) {
                view.statusAction();
            } else if (view.digits.length() == 8) {
                view.choose(SEND_KEY);
            } else if (view.focus < 0) {
                view.move(1);
            } else {
                view.choose(view.focus);
            }
            return true;
        }
        if (key == WatchUi.KEY_UP || key == WatchUi.KEY_DOWN) {
            view.move(key == WatchUi.KEY_DOWN ? 1 : -1);
            return true;
        }
        return false;
    }

    function onTap(event as WatchUi.ClickEvent) as Boolean {
        var xy = event.getCoordinates();
        if (view.entering) {
            var index = keyAt(xy[0], xy[1]);
            if (index >= 0) {
                view.focus = -1;
                view.choose(index);
            }
        } else if (xy[0] >= 113 && xy[0] <= 340 && xy[1] >= 295 && xy[1] <= 363) {
            view.statusAction();
        }
        return true;
    }
}
