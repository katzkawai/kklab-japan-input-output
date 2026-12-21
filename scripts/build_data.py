#!/usr/bin/env python3
import argparse
import csv
import json
import tempfile
import urllib.request
from pathlib import Path
from xml.etree import ElementTree as ET
from zipfile import ZipFile

SOURCE_URL = "https://www.soumu.go.jp/main_content/000954304.xlsx"
SOURCE_PAGE = "https://www.soumu.go.jp/toukei_toukatsu/data/io/2020/io20_00001.html"
NS = {"x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}

FINAL_DEMAND_LABELS = [
    "家計外消費支出",
    "民間消費支出",
    "一般政府消費支出",
    "国内総固定資本形成",
    "在庫純増",
    "輸出",
]

VALUE_ADDED_LABELS = [
    "家計外消費支出",
    "雇用者所得",
    "営業余剰",
    "固定資本減耗",
    "間接税",
    "（控除）補助金",
]


def read_workbook(path):
    with ZipFile(path) as archive:
        shared_strings = []
        if "xl/sharedStrings.xml" in archive.namelist():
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
        ref = cell.get("r")
        cell_type = cell.get("t")
        if cell_type == "inlineStr":
            cells[ref] = "".join(
                node.text or "" for node in cell.iter(f"{{{NS['x']}}}t")
            )
            continue
        value = cell.find("x:v", NS)
        if value is None or value.text is None:
            continue
        if cell_type == "s":
            cells[ref] = shared_strings[int(value.text)]
        elif cell_type == "str":
            cells[ref] = value.text
        else:
            cells[ref] = float(value.text)
    return cells


def invert_matrix(matrix):
    size = len(matrix)
    augmented = [
        [float(matrix[row][col]) for col in range(size)]
        + [1.0 if row == col else 0.0 for col in range(size)]
        for row in range(size)
    ]

    for col in range(size):
        pivot_row = max(range(col, size), key=lambda row: abs(augmented[row][col]))
        pivot_value = augmented[pivot_row][col]
        if abs(pivot_value) < 1e-12:
            raise ValueError("Matrix is singular and cannot be inverted")
        augmented[col], augmented[pivot_row] = augmented[pivot_row], augmented[col]
        augmented[col] = [value / pivot_value for value in augmented[col]]
        for row in range(size):
            if row == col:
                continue
            factor = augmented[row][col]
            if factor == 0.0:
                continue
            augmented[row] = [
                augmented[row][idx] - factor * augmented[col][idx]
                for idx in range(2 * size)
            ]

    inverse = [row[size:] for row in augmented]
    for i in range(size):
        for j in range(size):
            product = sum(matrix[i][k] * inverse[k][j] for k in range(size))
            expected = 1.0 if i == j else 0.0
            assert abs(product - expected) < 1e-10, f"Inverse check failed at ({i}, {j})"
    return inverse


def compute_analysis(matrix, sector_stats):
    size = len(matrix)
    input_coeffs = [
        [
            matrix[i][j] / sector_stats[j]["output"] if sector_stats[j]["output"] else 0.0
            for j in range(size)
        ]
        for i in range(size)
    ]

    import_coeffs = []
    for stats in sector_stats:
        domestic_demand = stats["intermediateSales"] + stats["domesticFinalDemand"]
        coeff = (-stats["imports"] / domestic_demand) if domestic_demand else 0.0
        import_coeffs.append(coeff)

    system_matrix = [
        [
            (1.0 if i == j else 0.0) - (1.0 - import_coeffs[i]) * input_coeffs[i][j]
            for j in range(size)
        ]
        for i in range(size)
    ]
    inverse = invert_matrix(system_matrix)

    col_sums = [sum(inverse[i][j] for i in range(size)) for j in range(size)]
    row_sums = [sum(inverse[i][j] for j in range(size)) for i in range(size)]
    avg_multiplier = sum(col_sums) / size

    return {
        "model": "competitive-import",
        "formula": "[I - (I - M^)A]^-1",
        "importCoefficients": [round(value, 6) for value in import_coeffs],
        "leontiefInverse": [
            [round(value, 6) for value in row] for row in inverse
        ],
        "multipliers": [round(value, 4) for value in col_sums],
        "powerOfDispersion": [round(value / avg_multiplier, 4) for value in col_sums],
        "sensitivityOfDispersion": [round(value / avg_multiplier, 4) for value in row_sums],
        "averageMultiplier": round(avg_multiplier, 4),
    }


def validate_data(data):
    sectors = data["sectors"]
    matrix = data["matrix"]
    sector_stats = data["sectorStats"]
    totals = data["totals"]

    size = len(sectors)
    assert size == 13, f"Expected 13 sectors, got {size}"
    assert len(matrix) == size and all(len(row) == size for row in matrix)
    assert len(sector_stats) == size
    assert data["finalDemandLabels"] == FINAL_DEMAND_LABELS
    assert data["valueAddedLabels"] == VALUE_ADDED_LABELS

    for row_index, row in enumerate(matrix):
        assert sum(row) == sector_stats[row_index]["intermediateSales"], (
            f"Row sum mismatch for sector {row_index}"
        )

    for col_index, stats in enumerate(sector_stats):
        assert sum(row[col_index] for row in matrix) == stats["intermediateInputs"], (
            f"Column sum mismatch for sector {col_index}"
        )
        assert stats["intermediateInputs"] + stats["valueAdded"] == stats["output"], (
            f"Input-output balance mismatch for sector {col_index}"
        )
        assert (
            stats["intermediateSales"] + stats["finalDemand"] + stats["imports"]
            == stats["output"]
        ), f"Supply-demand balance mismatch for sector {col_index}"

        expected_va_items = [
            stats["consumptionOutsideHouseholds"],
            stats["compensation"],
            stats["operatingSurplus"],
            stats["capitalConsumption"],
            stats["indirectTaxes"],
            stats["subsidies"],
        ]
        assert stats["valueAddedItems"] == expected_va_items, (
            f"valueAddedItems mismatch for sector {col_index}"
        )
        assert sum(expected_va_items) == stats["valueAdded"], (
            f"Value-added sum mismatch for sector {col_index}"
        )

        fd_items = stats["finalDemandItems"]
        assert len(fd_items) == len(FINAL_DEMAND_LABELS)
        assert sum(fd_items[:5]) == stats["domesticFinalDemand"], (
            f"Domestic final demand mismatch for sector {col_index}"
        )
        assert fd_items[5] == stats["exports"], (
            f"Exports mismatch for sector {col_index}"
        )
        assert sum(fd_items) == stats["finalDemand"], (
            f"Final demand sum mismatch for sector {col_index}"
        )

    outside_row_sum = sum(stats["consumptionOutsideHouseholds"] for stats in sector_stats)
    outside_col_sum = sum(stats["finalDemandItems"][0] for stats in sector_stats)
    assert outside_row_sum == outside_col_sum, (
        f"Outside-household consumption row/col mismatch: {outside_row_sum} != {outside_col_sum}"
    )

    assert totals["intermediateTransactions"] == sum(
        stats["intermediateSales"] for stats in sector_stats
    )
    assert totals["intermediateTransactions"] == sum(
        stats["intermediateInputs"] for stats in sector_stats
    )
    assert totals["domesticFinalDemand"] == sum(
        stats["domesticFinalDemand"] for stats in sector_stats
    )
    assert totals["exports"] == sum(stats["exports"] for stats in sector_stats)
    assert totals["finalDemand"] == sum(stats["finalDemand"] for stats in sector_stats)
    assert totals["imports"] == sum(stats["imports"] for stats in sector_stats)
    assert totals["output"] == sum(stats["output"] for stats in sector_stats)
    assert totals["valueAdded"] == sum(stats["valueAdded"] for stats in sector_stats)
    assert totals["consumptionOutsideHouseholds"] == outside_row_sum
    assert totals["gdp"] == totals["valueAdded"] - totals["consumptionOutsideHouseholds"]
    assert (
        totals["domesticFinalDemand"]
        - totals["consumptionOutsideHouseholds"]
        + totals["exports"]
        + totals["imports"]
        == totals["gdp"]
    )
    assert (
        totals["intermediateTransactions"] + totals["finalDemand"] + totals["imports"]
        == totals["output"]
    )
    assert (
        totals["intermediateTransactions"] + totals["valueAdded"] == totals["output"]
    )
    assert totals["finalDemand"] + totals["imports"] == totals["valueAdded"]

    expected_analysis = compute_analysis(matrix, sector_stats)
    assert data["analysis"] == expected_analysis, "Analysis fields do not match recomputed values"


def build(cells):
    sector_columns = [chr(ord("C") + index) for index in range(13)]
    sectors = [
        {"code": str(cells[f"{column}2"]), "name": str(cells[f"{column}3"])}
        for column in sector_columns
    ]
    matrix = [
        [round(cells[f"{column}{row}"]) for column in sector_columns]
        for row in range(4, 17)
    ]
    sector_stats = []
    for index, column in enumerate(sector_columns):
        outside = round(cells[f"{column}18"])
        compensation = round(cells[f"{column}19"])
        operating_surplus = round(cells[f"{column}20"])
        capital_consumption = round(cells[f"{column}21"])
        indirect_taxes = round(cells[f"{column}22"])
        subsidies = round(cells[f"{column}23"])
        value_added = round(cells[f"{column}24"])
        sector_stats.append(
            {
                "intermediateSales": round(cells[f"P{index + 4}"]),
                "domesticFinalDemand": round(cells[f"V{index + 4}"]),
                "exports": round(cells[f"X{index + 4}"]),
                "finalDemand": round(cells[f"Y{index + 4}"]),
                "imports": round(cells[f"AD{index + 4}"]),
                "output": round(cells[f"AF{index + 4}"]),
                "intermediateInputs": round(cells[f"{column}17"]),
                "consumptionOutsideHouseholds": outside,
                "compensation": compensation,
                "operatingSurplus": operating_surplus,
                "capitalConsumption": capital_consumption,
                "indirectTaxes": indirect_taxes,
                "subsidies": subsidies,
                "valueAdded": value_added,
                "valueAddedItems": [
                    outside,
                    compensation,
                    operating_surplus,
                    capital_consumption,
                    indirect_taxes,
                    subsidies,
                ],
                "finalDemandItems": [
                    round(cells[f"{item_column}{index + 4}"])
                    for item_column in ["Q", "R", "S", "T", "U", "X"]
                ],
            }
        )

    outside_total = round(cells["P18"])
    value_added_total = round(cells["P24"])
    data = {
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
            "domesticFinalDemand": round(cells["V17"]),
            "exports": round(cells["X17"]),
            "finalDemand": round(cells["Y17"]),
            "imports": round(cells["AD17"]),
            "output": round(cells["AF17"]),
            "consumptionOutsideHouseholds": outside_total,
            "valueAdded": value_added_total,
            "gdp": value_added_total - outside_total,
        },
        "finalDemandLabels": FINAL_DEMAND_LABELS,
        "valueAddedLabels": VALUE_ADDED_LABELS,
        "analysis": compute_analysis(matrix, sector_stats),
    }
    validate_data(data)
    return data


def enrich_existing_json(raw_data):
    sector_stats = []
    for stats in raw_data["sectorStats"]:
        outside = stats.get("consumptionOutsideHouseholds")
        if outside is None:
            outside = stats["valueAdded"] - (
                stats["compensation"]
                + stats["operatingSurplus"]
                + stats["capitalConsumption"]
                + stats["indirectTaxes"]
                + stats["subsidies"]
            )
        enriched = {
            "intermediateSales": stats["intermediateSales"],
            "domesticFinalDemand": stats["domesticFinalDemand"],
            "exports": stats["exports"],
            "finalDemand": stats["finalDemand"],
            "imports": stats["imports"],
            "output": stats["output"],
            "intermediateInputs": stats["intermediateInputs"],
            "consumptionOutsideHouseholds": outside,
            "compensation": stats["compensation"],
            "operatingSurplus": stats["operatingSurplus"],
            "capitalConsumption": stats["capitalConsumption"],
            "indirectTaxes": stats["indirectTaxes"],
            "subsidies": stats["subsidies"],
            "valueAdded": stats["valueAdded"],
            "valueAddedItems": [
                outside,
                stats["compensation"],
                stats["operatingSurplus"],
                stats["capitalConsumption"],
                stats["indirectTaxes"],
                stats["subsidies"],
            ],
            "finalDemandItems": stats["finalDemandItems"],
        }
        sector_stats.append(enriched)

    outside_total = sum(s["consumptionOutsideHouseholds"] for s in sector_stats)
    value_added_total = sum(s["valueAdded"] for s in sector_stats)
    data = {
        "meta": raw_data["meta"],
        "sectors": raw_data["sectors"],
        "matrix": raw_data["matrix"],
        "sectorStats": sector_stats,
        "totals": {
            "intermediateTransactions": sum(s["intermediateSales"] for s in sector_stats),
            "domesticFinalDemand": sum(s["domesticFinalDemand"] for s in sector_stats),
            "exports": sum(s["exports"] for s in sector_stats),
            "finalDemand": sum(s["finalDemand"] for s in sector_stats),
            "imports": sum(s["imports"] for s in sector_stats),
            "output": sum(s["output"] for s in sector_stats),
            "consumptionOutsideHouseholds": outside_total,
            "valueAdded": value_added_total,
            "gdp": value_added_total - outside_total,
        },
        "finalDemandLabels": FINAL_DEMAND_LABELS,
        "valueAddedLabels": VALUE_ADDED_LABELS,
        "analysis": compute_analysis(raw_data["matrix"], sector_stats),
    }
    validate_data(data)
    return data


def write_outputs(root, data):
    assets = root / "assets"
    output = root / "data"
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


def validate_outputs(root):
    json_path = root / "data" / "io-2020-13.json"
    js_path = root / "assets" / "data.js"
    csv_path = root / "data" / "io-2020-13.csv"

    data = json.loads(json_path.read_text(encoding="utf-8"))
    validate_data(data)

    js_text = js_path.read_text(encoding="utf-8").strip()
    assert js_text.startswith("window.IO_DATA=") and js_text.endswith(";"), (
        "assets/data.js wrapper format mismatch"
    )
    js_data = json.loads(js_text[len("window.IO_DATA=") : -1])
    assert js_data == data, "assets/data.js does not match data/io-2020-13.json"

    with csv_path.open("r", encoding="utf-8-sig", newline="") as file:
        rows = list(csv.reader(file))
    expected_header = ["売り手＼買い手"] + [sector["name"] for sector in data["sectors"]]
    assert rows[0] == expected_header, "CSV header mismatch"
    assert len(rows) == len(data["sectors"]) + 1, "CSV row count mismatch"
    for index, (sector, matrix_row) in enumerate(zip(data["sectors"], data["matrix"])):
        assert rows[index + 1] == [sector["name"]] + [str(v) for v in matrix_row], (
            f"CSV row {index + 1} mismatch"
        )


def main():
    parser = argparse.ArgumentParser(
        description="総務省 2020年産業連関表（13部門分類）のデータを生成・検証します。"
    )
    parser.add_argument("--input", type=Path, help="ダウンロード済みのExcel原表パス")
    parser.add_argument(
        "--rebuild-from-json",
        action="store_true",
        help="既存の data/io-2020-13.json から派生指標を再計算して出力を更新する",
    )
    parser.add_argument(
        "--validate",
        action="store_true",
        help="生成済みの JSON / JS / CSV ファイルの整合性と会計恒等式を検証する",
    )
    parser.add_argument("--root", type=Path, default=Path(__file__).resolve().parents[1])
    args = parser.parse_args()

    if args.validate:
        validate_outputs(args.root)
        print("Validation passed: JSON, JS, CSV, accounting identities, and Leontief inverse verified.")
        return

    if args.rebuild_from_json:
        raw_data = json.loads((args.root / "data" / "io-2020-13.json").read_text(encoding="utf-8"))
        data = enrich_existing_json(raw_data)
    elif args.input:
        data = build(read_workbook(args.input))
    else:
        with tempfile.NamedTemporaryFile(suffix=".xlsx") as temporary:
            urllib.request.urlretrieve(SOURCE_URL, temporary.name)
            data = build(read_workbook(temporary.name))

    write_outputs(args.root, data)
    validate_outputs(args.root)


if __name__ == "__main__":
    main()
