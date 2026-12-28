# Workout Split on a fēnix 8

For the **47 mm and 51 mm AMOLED** models, Garmin target `fenix847mm`. You can send Push A, Pull A, Push B or Pull B to Strength. Send one workout at a time. A new accepted transfer replaces the previous watch code. Download FIT works offline on all four splits.

## Install or update on Windows

For the numeric keypad and all four splits, update the original Push A app once over USB. Use the same `MYSPLIT.PRG` filename and replace only that file. Keep the previous build on the laptop in case you want to switch back.

1. Plug the watch into the laptop with a USB data cable. Unlock the watch and choose file transfer if asked.
2. Open **File Explorer → This PC → fēnix 8 → Internal Storage → GARMIN → APPS**. Copy only `MYSPLIT.PRG` into **APPS**. Leave existing apps and workouts in place. If the device is missing, close Garmin Express and check **Watch Settings → System → Advanced → USB Mode → MTP**. [Garmin USB settings](https://www8.garmin.com/manuals-apac/webhelp/fenix8series/EN-SG/GUID-BF41A365-C2D8-4A86-91A5-D61C758D7439-5121.html) · [Garmin sideloading](https://developer.garmin.com/connect-iq/connect-iq-basics/your-first-app/)
3. Wait for the copy to finish, disconnect and press **START** from the watch face. Look for **Workout Split** in the app list. Try **Edit → Add** if it is hidden. Open it to see the **Watch code** keypad. [Garmin app list](https://www8.garmin.com/manuals-apac/webhelp/fenix8series/EN-SG/GUID-58BC3D41-C621-49DD-AF12-05A8720C1C37-1615.html)

## Test one transfer after both updates go live

1. Keep the phone online with the watch connected in Garmin Connect. In the dashboard open **Workout → Pull A → Garmin workout** below the exercises. You can choose any split. Use **Preferences → Garmin Sync** if the phone has no saved relay.
2. Note the first exercise, its working weights, reps and rest. For an easy way to spot the new file, change the first warm-up to **11 reps** in the preview if it originally showed 12. File edits leave your training history unchanged.
3. Tap **Send to Garmin**. If prompted on the phone, enter the private phone sync code only after checking the relay address. A separate eight-digit watch code will appear. It lasts up to ten minutes. Keep it private.
4. Open **Workout Split** on the watch. Tap the eight digits shown in two groups of four, including any leading zero. Use backspace for mistakes. Tap the green checkmark or press **START** to send. Only this short code belongs on the watch.
5. After **Pull A saved** or **Check Strength**, choose **Done**. Press **START → Activities → Gym → Strength**. Find **Pull A KG** (or the split you selected) and inspect the steps before starting. Check the distinctive warm-up, working sets, added or paired kg where applicable, order, skipped lifts and rest. If the workout already existed, compare the edited number. A matching preview confirms the import without recording a test activity. [Garmin Strength instructions](https://www8.garmin.com/manuals/webhelp/GUID-EECCAC99-90D6-4AB1-9A3A-EC433D3365E2/EN-US/GUID-573EC4B6-D45B-46E7-BE37-FB542CBB4FC1.html)
6. For a live check, choose **Do Workout** during your next real workout and verify the first rest timer. Use your intended warm-up if you edited the file as a marker. Avoid saving a dummy activity, which the dashboard could import as training.

## Using the watch buttons

Use **UP** or **DOWN** to highlight a number and **START** to enter it. After eight digits, press **START** again to confirm. **BACK** erases the last digit or exits if the code is empty. **Retry** opens a blank keypad.

## If anything looks wrong

- **Check code** means the code may be mistyped, replaced or expired. A relay restart can clear a pending transfer. Send again from the phone for a new code.
- **Check Strength** means Garmin returned no matching stored workout. Check the native workout list before retrying. This prototype never deletes or replaces workouts. Repeated sends can create duplicates.
- **Update relay** means the phone and watch need the updated service at the same address. **Sync failed** calls for checking Garmin Connect and the phone's internet connection.
- If the workout is missing or different, keep the phone preview and use **Download FIT** as the USB fallback. Record the watch message, software version and first mismatching field. Keep codes, private URLs and workout files out of reports.

The fēnix 8 simulator can return an empty result for a valid Strength workout. The device's Strength list is the final check. The file uses [Garmin's Training and Strength Training combination](https://developer.garmin.com/fit/cookbook/encoding-workout-files/).
