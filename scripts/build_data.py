#!/usr/bin/env python3
import argparse
import csv
import json
import re
import tempfile
import urllib.request
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

SOURCE_URL = "https://www.soumu.go.jp/main_content/000954304.xlsx"
SOURCE_PAGE = "https://www.soumu.go.jp/toukei_toukatsu/data/io/2020/io20_00001.html"
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def column_number(reference):
    letters = re.match(r"[A-Z]+", reference).group()
    number = 0
    for letter in letters:
        number = number * 26 + ord(letter) - ord("A") + 1
    return number


def read_workbook(path):
    with ZipFile(path) as archive:
        shared_strings = []
        shared_root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
        for item in shared_root:
            shared_strings.append(
                "".join(
                    node.text or ""
                    for node in item.iter(f"{{{NS['x']}}}t")
                )
            )
        sheet = ET.fromstring(archive.read("xl/worksheets/sheet1.xml"))

    cells = {}
    for cell in sheet.findall(".//x:c", NS):
        value = cell.find("x:v", NS)
        if value is None:
            continue
        if cell.get("t") == "s":
            cells[cell.get("r")] = shared_strings[int(value.text)]
        else:
            cells[cell.get("r")] = float(value.text)
    return cells


def build(cells):
    sector_columns = [chr(ord("C") + index) for index in range(13)]
    sectors = [
        {"code": cells[f"{column}2"], "name": cells[f"{column}3"]}
        for column in sector_columns
    ]
    matrix = [
        [round(cells[f"{column}{row}"]) for column in sector_columns]
        for row in range(4, 17)
    ]
    sector_stats = []
    for index, column in enumerate(sector_columns):
        sector_stats.append(
            {
                "intermediateSales": round(cells[f"P{index + 4}"]),
                "domesticFinalDemand": round(cells[f"V{index + 4}"]),
                "exports": round(cells[f"X{index + 4}"]),
                "finalDemand": round(cells[f"Y{index + 4}"]),
                "imports": round(cells[f"AD{index + 4}"]),
                "output": round(cells[f"AF{index + 4}"]),
                "intermediateInputs": round(cells[f"{column}17"]),
                "compensation": round(cells[f"{column}19"]),
                "operatingSurplus": round(cells[f"{column}20"]),
                "capitalConsumption": round(cells[f"{column}21"]),
                "indirectTaxes": round(cells[f"{column}22"]),
                "subsidies": round(cells[f"{column}23"]),
                "valueAdded": round(cells[f"{column}24"]),
                "finalDemandItems": [
                    round(cells[f"{item_column}{index + 4}"])
                    for item_column in ["Q", "R", "S", "T", "U", "X"]
                ],
            }
        )

    for row_index, row in enumerate(matrix):
        assert sum(row) == sector_stats[row_index]["intermediateSales"]
    for column_index in range(13):
        assert sum(row[column_index] for row in matrix) == sector_stats[column_index]["intermediateInputs"]
        stats = sector_stats[column_index]
        assert stats["intermediateInputs"] + stats["valueAdded"] == stats["output"]
        assert stats["intermediateSales"] + stats["finalDemand"] + stats["imports"] == stats["output"]

    return {
        "meta": {
            "year": 2020,
            "title": "令和2年（2020年）産業連関表 取引基本表（生産者価格評価表）",
            "classification": "13部門分類",
            "unit": "百万円",
            "source": "総務省",
            "sourcePage": SOURCE_PAGE,
            "sourceFile": SOURCE_URL,
        },
        "sectors": sectors,
        "matrix": matrix,
        "sectorStats": sector_stats,
        "totals": {
            "intermediateTransactions": round(cells["P17"]),
            "finalDemand": round(cells["Y17"]),
            "output": round(cells["AF17"]),
            "valueAdded": round(cells["P24"]),
        },
        "finalDemandLabels": [
            "家計外消費支出",
            "民間消費支出",
            "一般政府消費支出",
            "国内総固定資本形成",
            "在庫純増",
            "輸出",
        ],
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--input", type=Path)
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    if args.input:
        source_path = args.input
        data = build(read_workbook(source_path))
    else:
        with tempfile.NamedTemporaryFile(suffix=".xlsx") as temporary:
            urllib.request.urlretrieve(SOURCE_URL, temporary.name)
            data = build(read_workbook(temporary.name))

    assets = args.root / "assets"
    output = args.root / "data"
    assets.mkdir(exist_ok=True)
    output.mkdir(exist_ok=True)
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    (assets / "data.js").write_text(f"window.IO_DATA={payload};\n", encoding="utf-8")
    (output / "io-2020-13.json").write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    with (output / "io-2020-13.csv").open("w", encoding="utf-8-sig", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["売り手＼買い手"] + [sector["name"] for sector in data["sectors"]])
        for sector, row in zip(data["sectors"], data["matrix"]):
            writer.writerow([sector["name"]] + row)


if __name__ == "__main__":
    main()
