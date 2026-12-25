"""Build src/household-portions.json: how much one bowl, piece or cup weighs.

USDA weights are read from the pinned archives by their exact original wording;
the bowl of rice and the steamed bun come from a National Taiwan University
Hospital dietitian's table. Nothing here changes any nutrient value.
"""

import csv
import io
import json
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent.parent
SR = "FoodData_Central_sr_legacy_food_csv_2018-04/"
FNDDS = "FoodData_Central_survey_food_csv_2024-10-31/"
SOURCES = {
    "usda": {
        "name": "美国农业部 SR Legacy 份量表",
        "url": "https://fdc.nal.usda.gov/",
    },
    "fndds": {
        "name": "美国农业部 FNDDS 2021–2023 份量表",
        "url": "https://fdc.nal.usda.gov/",
    },
    "ntuh": {
        "name": "台大医院营养师《醣类食物的份量代换》（2018 年 6 月）",
        "url": "https://health.ntuh.gov.tw/health/NTUH_e_Net/NTUH_e_Net_no151/%E9%86%A3%E9%A1%9E%E9%A3%9F%E7%89%A9%E7%9A%84%E4%BB%BD%E9%87%8F%E4%BB%A3%E6%8F%9B.pdf",
    },
}


def rows(archive, name):
    return csv.DictReader(io.TextIOWrapper(archive.open(name), "utf-8"))


def main():
    with ZipFile(ROOT / "data-source/usda-sr-legacy-2018.zip") as z:
        usda = {}
        for r in rows(z, SR + "food_portion.csv"):
            usda.setdefault((r["fdc_id"], f"{r['amount']}|{r['modifier']}"), set()).add(
                r["gram_weight"]
            )
    with ZipFile(ROOT / "data-source/usda-fndds-2021-2023.zip") as z:
        codes = {r["fdc_id"]: r["food_code"] for r in rows(z, FNDDS + "survey_fndds_food.csv")}
        fndds = {
            (codes[r["fdc_id"]], r["portion_description"]): r["gram_weight"]
            for r in rows(z, FNDDS + "food_portion.csv")
        }
    curated = {f["id"]: f["fdcId"] for f in json.loads((ROOT / "src/foods.json").read_text("utf-8"))}

    foods = {}
    for line in (ROOT / "scripts/household-portions.tsv").read_text("utf-8").splitlines():
        if not line or line.startswith("#"):
            continue
        food_id, label, source, original = line.split("\t")
        if source == "usda":
            key = curated.get(food_id) or food_id.removeprefix("usda-")
            # Two weights under one wording cannot be told apart, so refuse them.
            (grams,) = usda[key, original]
            original = original.replace("|", " ")
        elif source == "fndds":
            grams = fndds[food_id.removeprefix("fndds-"), original]
        else:
            grams, original = original.split("|")
        grams = float(grams)
        foods.setdefault(food_id, []).append(
            {
                "label": label,
                "grams": int(grams) if grams.is_integer() else grams,
                "source": source,
                "original": original,
            }
        )
    out = json.dumps({"sources": SOURCES, "foods": foods}, ensure_ascii=False, indent=2)
    (ROOT / "src/household-portions.json").write_text(out + "\n", "utf-8")
    print(len(foods), "foods")


if __name__ == "__main__":
    main()
