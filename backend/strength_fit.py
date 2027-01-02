"""Reduce an original Garmin activity to strength results. Never retain the FIT."""
from io import BytesIO
import re
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED, ZIP_STORED
import zlib

from garmin_fit_sdk import Decoder, Stream

MAX_BYTES = 4 * 1024 * 1024


def strength_split(*names):
    matches = {m[1].title() for value in names
               if (m := re.fullmatch(r"((?:push|pull) [ab])(?: v[23])?(?: kg)?", str(value).strip().lower()))}
    return matches.pop() if len(matches) == 1 else None


def _fit_bytes(chunks):
    data = bytearray()
    for chunk in chunks:
        if len(data) + len(chunk) > MAX_BYTES:
            raise ValueError()
        data.extend(chunk)
    if data[8:12] == b".FIT":
        return data
    # Garmin normally delivers one zipped activity. Don't extract paths to disk.
    try:
        with ZipFile(BytesIO(data)) as archive:
            files = [f for f in archive.infolist() if f.filename.lower().endswith(".fit")]
            if (len(files) != 1 or files[0].file_size > MAX_BYTES or
                    files[0].compress_type not in (ZIP_STORED, ZIP_DEFLATED)):
                raise ValueError()
            return archive.read(files[0])
    except (BadZipFile, OSError, EOFError, RuntimeError, zlib.error) as error:
        raise ValueError() from error


def _pair(row):
    # Some watches repeat the same category three times. Competing guesses
    # without a unique programmed exercise are not a match.
    def values(field):
        value = row.get(field)
        return value if isinstance(value, list) else [value]

    # FIT invalid-value padding decodes to None. A completely empty field
    # may be absent, even if its partner contains several values.
    pairs = {(category, variant) for category, variant in zip(values("category"), values("category_subtype"))
             if category is not None and variant is not None}
    return pairs.pop() if len(pairs) == 1 else None


def read_activity(chunks):
    messages, errors = Decoder(Stream.from_byte_array(_fit_bytes(chunks))).read(
        convert_types_to_strings=False, convert_datetimes_to_dates=False,
        merge_heart_rates=False, expand_components=False, expand_sub_fields=False)
    if errors or [f.get("type") for f in messages.get("file_id_mesgs", [])] != [4]:
        raise ValueError()
    sessions = messages.get("session_mesgs", [])
    if len(sessions) > 1 or any(s.get("sub_sport") not in (None, 0, 20) for s in sessions):
        raise ValueError()
    start = sessions[0].get("start_time") if sessions else None
    split = strength_split(*(w.get("wkt_name") for w in messages.get("workout_mesgs", [])))
    steps = {}
    for step in messages.get("workout_step_mesgs", []):
        index = step.get("message_index")
        if index is not None:
            steps[index] = step if index not in steps else None
    titles = {(t.get("exercise_category"), t.get("exercise_name")): t.get("wkt_step_name")
              for t in messages.get("exercise_title_mesgs", [])}
    rows = []
    for observed in messages.get("set_mesgs", []):
        reps = observed.get("repetitions")
        if observed.get("set_type") != 1 or type(reps) is not int or not 1 <= reps <= 1000:
            continue
        row = {"reps": reps}
        # The SDK scales set.weight to kg. Workout-step weights are targets.
        kg = observed.get("weight")
        if type(kg) in (float, int) and 0 <= kg <= 2000:
            row["kg"] = kg
        if start is not None and "start_time" in observed:
            offset = observed["start_time"] - start
            if 0 <= offset < 86400:
                row["offset"] = offset
        index = observed.get("wkt_step_index")
        if index is not None:
            row["step"] = index
        step = steps.get(index, {})
        if step is None or step.get("intensity") not in (None, 0, 2):
            step = {}
            pair = None
        else:
            active = _pair(observed)
            planned = step.get("exercise_category"), step.get("exercise_name")
            pair = active if None in planned else planned
            if active and active != pair:
                pair = None
        if pair:
            row["pair"] = list(pair)
        # Only pass structured hints. Names, notes, GPS, health streams and
        # device identifiers never leave the relay.
        label = step.get("wkt_step_name") or ""
        names = {titles.get(pair), re.sub(r" (?:WU|\d+/\d+)$", "", label)}
        variants = names.intersection({"Smith Machine RDL", "Romanian Deadlift"})
        if pair == (8, 23) and len(variants) == 1:
            row["smith"] = "Smith Machine RDL" in variants
        if step.get("intensity") == 2:
            row["phase"] = "warmup"
        elif step.get("intensity") == 0:
            row["phase"] = "work"
            if match := re.search(r" (\d{1,2})/(\d{1,2})$", label):
                if 1 <= int(match[1]) <= int(match[2]):
                    row.update(position=int(match[1]), total=int(match[2]))
        rows.append(row)
        if len(rows) > 150:
            raise ValueError()
    return {"sets": rows, **({"split": split} if split else {})}
