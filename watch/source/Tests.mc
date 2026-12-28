import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Test;

(:test)
class TestWorkoutView extends WorkoutView {
    var count as Number = 0;
    var route as String = "";

    function initialize() {
        WorkoutView.initialize();
    }

    function download(path as String, code as String) as Void {
        count++;
        route = path;
        Test.assertEqual("00012345", code);
    }
}

(:test)
function relayCompatibility(logger as Test.Logger) as Boolean {
    var view = new TestWorkoutView();
    view.sync("00012345");
    Test.assertEqual("/watch/workout.fit", view.route);
    view.sync("00012345");
    view.received(401, null);
    Test.assertEqual(1, view.count);
    view.sync("00012345");
    view.received(404, null);
    Test.assertEqual("/watch/push-a.fit", view.route);
    Test.assert(view.busy);
    view.received(404, null);
    Test.assert(!view.busy && view.title.equals("Update relay"));
    Test.assertEqual(3, view.count);
    view.sync("00012345");
    view.received(200, null);
    Test.assert(view.checkStrength);
    Test.assertEqual(4, view.count);
    return true;
}

(:test)
function transferCode(logger as Test.Logger) as Boolean {
    Test.assertEqual("00012345", watchCode("00012345"));
    Test.assertEqual("00012345", watchCode("0001 2345"));
    Test.assert(watchCode("") == null);
    Test.assert(watchCode("1234567") == null);
    Test.assert(watchCode("123456789") == null);
    Test.assert(watchCode("0000 123") == null);
    Test.assert(watchCode("abcdefg8") == null);
    return true;
}

(:test)
function keypadEntry(logger as Test.Logger) as Boolean {
    var view = new TestWorkoutView();
    Test.assert(view.entering && view.digits.equals(""));
    view.choose(DELETE_KEY);
    view.choose(0);
    view.choose(DELETE_KEY);
    Test.assertEqual("", view.digits);
    var keys = [ZERO_KEY, ZERO_KEY, ZERO_KEY, 0, 1, 2, 3];
    for (var i = 0; i < keys.size(); ++i) {
        view.choose(keys[i]);
    }
    view.choose(SEND_KEY);
    Test.assertEqual("0001234", view.digits);
    Test.assertEqual(0, view.count);
    view.choose(8);
    view.choose(1);
    Test.assertEqual("00012349", view.digits);
    view.choose(DELETE_KEY);
    view.choose(4);
    Test.assertEqual("00012345", view.digits);
    Test.assertEqual(0, view.count);
    view.choose(SEND_KEY);
    view.choose(SEND_KEY);
    view.statusAction();
    Test.assert(view.busy && !view.entering && view.digits.equals(""));
    Test.assertEqual(1, view.count);
    Test.assertEqual("/watch/workout.fit", view.route);
    view.received(401, null);
    view.statusAction();
    Test.assert(view.entering && !view.busy && view.digits.equals("") && view.focus == -1);
    return true;
}

(:test)
function keypadButtons(logger as Test.Logger) as Boolean {
    var view = new TestWorkoutView();
    view.move(-1);
    Test.assertEqual(ZERO_KEY, view.focus);
    view.move(1);
    Test.assertEqual(0, view.focus);
    for (var i = 0; i < 9; ++i) {
        Test.assertEqual((i + 1).toString(), keyDigit(view.focus));
        view.move(1);
    }
    Test.assertEqual(ZERO_KEY, view.focus);
    for (var j = 0; j < 8; ++j) {
        view.choose(view.focus);
    }
    Test.assertEqual("00000000", view.digits);
    Test.assertEqual(0, view.count);
    return true;
}

(:test)
function keypadTouch(logger as Test.Logger) as Boolean {
    for (var i = 0; i < 12; ++i) {
        Test.assertEqual(i, keyAt(keyX(i), keyY(i)));
    }
    Test.assertEqual(DELETE_KEY, keyAt(125, 369));
    Test.assertEqual(ZERO_KEY, keyAt(227, 369));
    Test.assertEqual(SEND_KEY, keyAt(329, 369));
    Test.assertEqual(-1, keyAt(176, 144));
    Test.assertEqual(-1, keyAt(227, 181));
    Test.assertEqual(-1, keyAt(227, 81));
    Test.assertEqual(-1, keyAt(0, 0));
    return true;
}

(:test)
function splitNames(logger as Test.Logger) as Boolean {
    Test.assertEqual("Push A", workoutName("Push A KG"));
    Test.assertEqual("Pull A", workoutName("Pull A KG"));
    Test.assertEqual("Push B", workoutName("Push B KG"));
    Test.assertEqual("Pull B", workoutName("Pull B KG"));
    Test.assert(workoutName("Pull C KG") == null);
    Test.assert(workoutName("Push A KG copy") == null);
    Test.assert(workoutName(null) == null);
    return true;
}

(:test)
function unconfirmedDownload(logger as Test.Logger) as Boolean {
    var view = new WorkoutView();
    view.busy = true;
    view.received(200, null);
    Test.assert(view.checkStrength && !view.busy && view.title.equals("Check Strength"));
    view.received(404, null);
    Test.assert(view.title.equals("Check Strength"));
    view.sync("00012345");
    Test.assert(!view.busy);
    view = new WorkoutView();
    view.busy = true;
    view.received(200, "Push A KG");
    Test.assert(view.title.equals("Check Strength"));
    return true;
}

(:test)
function offlineAndRetry(logger as Test.Logger) as Boolean {
    var view = new WorkoutView();
    view.sync("00000");
    Test.assert(!view.busy && view.title.equals("Use 8 digits"));
    view.busy = true;
    view.received(401, null);
    Test.assert(!view.busy && view.title.equals("Check code"));
    view.busy = true;
    view.received(404, null);
    Test.assert(view.title.equals("Update relay"));
    view.busy = true;
    view.received(Communications.STORAGE_FULL, null);
    Test.assert(view.title.equals("Storage full"));
    view.busy = true;
    view.received(-104, null);
    Test.assert(!view.checkStrength && !view.busy && view.title.equals("Sync failed"));
    return true;
}

(:test)
function roundDisplay(logger as Test.Logger) as Boolean {
    var surface = Graphics.createBufferedBitmap({:width=>16, :height=>16});
    var bitmap = surface.get() as Graphics.BufferedBitmap;
    var dc = bitmap.getDc();
    // Available chords inside the 454 px display at each text baseline.
    var titles = ["Push A saved", "Pull B saved", "Syncing", "Check Strength", "Use 8 digits", "Storage full", "Update relay", "Sync failed"];
    for (var i = 0; i < titles.size(); ++i) {
        var label = titles[i];
        var width = dc.getTextWidthInPixels(label, Graphics.FONT_MEDIUM);
        Test.assert(width <= 396);
    }
    var hints = ["Open Garmin Connect", "Check Connect (-104)", "Import unconfirmed", "Check watch storage", "Or resend on phone"];
    for (var j = 0; j < hints.size(); ++j) {
        var hint = hints[j];
        Test.assert(dc.getTextWidthInPixels(hint, Graphics.FONT_XTINY) <= 424);
    }
    Test.assert(dc.getTextWidthInPixels("Retry", Graphics.FONT_SMALL) <= 202);
    Test.assert(dc.getTextWidthInPixels("WATCH CODE", Graphics.FONT_XTINY) <= 205);
    Test.assert(dc.getTextWidthInPixels("WORKOUT SPLIT", Graphics.FONT_XTINY) <= 304);
    return true;
}
