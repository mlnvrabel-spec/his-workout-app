import Toybox.Communications;
import Toybox.Graphics;
import Toybox.Lang;
import Toybox.Test;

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
function unconfirmedDownload(logger as Test.Logger) as Boolean {
    var view = new PushView();
    view.busy = true;
    view.received(200, null);
    Test.assert(view.checkStrength && !view.busy && view.title.equals("Check Strength"));
    view.received(404, null);
    Test.assert(view.title.equals("Check Strength"));
    view.sync("00012345");
    Test.assert(!view.busy);
    view = new PushView();
    view.busy = true;
    view.received(200, "Push A KG");
    Test.assert(view.title.equals("Check Strength"));
    return true;
}

(:test)
function offlineAndRetry(logger as Test.Logger) as Boolean {
    var view = new PushView();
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
    var titles = ["Push A saved", "Check Strength", "Use 8 digits", "Storage full", "Update relay", "Sync failed"];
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
    Test.assert(dc.getTextWidthInPixels("Sync", Graphics.FONT_SMALL) <= 202);
    Test.assert(dc.getTextWidthInPixels("WORKOUT SPLIT", Graphics.FONT_XTINY) <= 304);
    return true;
}
