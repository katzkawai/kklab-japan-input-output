(() => {
  "use strict";

  const data = window.IO_DATA;
  if (!data) return;

  const state = {
    sector: 2,
    mode: "value",
    cell: { row: 2, column: 3 },
    excludeSelf: false,
    shock: 1000000,
  };

  const number = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const twoDecimal = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const percent = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 });

  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];

  const matrixCells = [];
  const rowLabels = [];
  const columnLabels = [];

  function normalizeZero(value, digits = 1) {
    const factor = 10 ** digits;
    const rounded = Math.round(value * factor) / factor;
    return rounded === 0 ? 0 : value;
  }

  function trillion(millions) {
    return decimal.format(normalizeZero(millions / 1000000, 1));
  }

  function formatAmountParts(millions) {
    if (millions === 0) {
      return { text: "0.0", unit: "兆円" };
    }
    const abs = Math.abs(millions);
    if (abs >= 100000) {
      return {
        text: decimal.format(normalizeZero(millions / 1000000, 1)),
        unit: "兆円",
      };
    }
    if (abs >= 100) {
      return {
        text: number.format(normalizeZero(Math.round(millions / 100), 0)),
        unit: "億円",
      };
    }
    return {
      text: number.format(Math.round(millions)),
      unit: "百万円",
    };
  }

  function formatAmountText(millions) {
    const { text, unit } = formatAmountParts(millions);
    return `${text} ${unit}`;
  }

  function formatAmountHtml(millions) {
    const { text, unit } = formatAmountParts(millions);
    return `${text}<small>${unit}</small>`;
  }

  function metricValue(row, column) {
    const value = data.matrix[row][column];
    if (state.mode === "coefficient") {
      const output = data.sectorStats[column].output;
      return output ? (value / output) * 100 : 0;
    }
    if (state.mode === "input") {
      const total = data.sectorStats[column].intermediateInputs;
      return total ? (value / total) * 100 : 0;
    }
    if (state.mode === "output") {
      const total = data.sectorStats[row].intermediateSales;
      return total ? (value / total) * 100 : 0;
    }
    return value;
  }

  function metricMaximum() {
    let maximum = 0;
    for (let r = 0; r < data.matrix.length; r += 1) {
      for (let c = 0; c < data.matrix[r].length; c += 1) {
        maximum = Math.max(maximum, metricValue(r, c));
      }
    }
    return maximum;
  }

  function cellColor(value, maximum) {
    if (value <= 0 || maximum <= 0) return "#f1f3ef";
    const intensity = Math.max(0.055, Math.sqrt(value / maximum));
    const start = [239, 243, 237];
    const end = [8, 105, 79];
    const rgb = start.map((channel, index) => Math.round(channel + (end[index] - channel) * intensity));
    return `rgb(${rgb.join(",")})`;
  }

  function formatMetricText(value) {
    return state.mode === "value" ? formatAmountText(value) : `${percent.format(normalizeZero(value, 1))}%`;
  }

  function setCrosshair(activeRow, activeColumn) {
    const hasActive = activeRow !== null && activeColumn !== null;
    for (let r = 0; r < matrixCells.length; r += 1) {
      for (let c = 0; c < matrixCells[r].length; c += 1) {
        const isCrosshair = hasActive && (r === activeRow || c === activeColumn) && !(r === activeRow && c === activeColumn);
        matrixCells[r][c].classList.toggle("crosshair", isCrosshair);
      }
    }
    rowLabels.forEach((label, index) => label.classList.toggle("hover-active", hasActive && index === activeRow));
    columnLabels.forEach((label, index) => label.classList.toggle("hover-active", hasActive && index === activeColumn));
  }

  function updateReadout(row, column) {
    const seller = data.sectors[row].name;
    const buyer = data.sectors[column].name;
    const rawValue = data.matrix[row][column];
    const value = metricValue(row, column);
    const readout = $("#cell-readout");
    const labels = {
      value: "部門間取引額",
      coefficient: `投入係数（${buyer}の国内生産額に対する割合）`,
      input: `${buyer}の中間投入合計に占める割合`,
      output: `${seller}の中間販売合計に占める割合`,
    };
    readout.querySelector("small").textContent = labels[state.mode];
    readout.querySelector("strong").textContent = `${seller} → ${buyer}`;
    readout.querySelector("output").innerHTML = state.mode === "value"
      ? formatAmountHtml(rawValue)
      : `${percent.format(normalizeZero(value, 1))}<small>%</small>`;
    $("#readout-sub").textContent = state.mode === "value"
      ? `原表値：${number.format(rawValue)} 百万円`
      : `取引額：${formatAmountText(rawValue)}（${number.format(rawValue)} 百万円）`;

    let plainText = "";
    if (rawValue === 0) {
      plainText = `${seller}から${buyer}への直接の中間取引は計上されていません。`;
    } else if (state.mode === "value") {
      plainText = row === column
        ? `${seller}の内部（素材・部品・下請けなど同部門どうし）で ${formatAmountText(rawValue)} の取引が行われました。`
        : `${seller}が供給した財・サービスのうち ${formatAmountText(rawValue)} 分を、${buyer}が生産のための原材料・サービスとして購入しました。`;
    } else if (state.mode === "coefficient") {
      plainText = `${buyer}が100円分の生産を行うために、${seller}から約 ${percent.format(normalizeZero(value, 1))} 円分の財・サービスを仕入れています。`;
    } else if (state.mode === "input") {
      const totalIn = data.sectorStats[column].intermediateInputs;
      plainText = `${buyer}の原材料・サービス仕入れ合計（${formatAmountText(totalIn)}）のうち、${percent.format(normalizeZero(value, 1))}% を${seller}が占めています。`;
    } else {
      const totalOut = data.sectorStats[row].intermediateSales;
      plainText = `${seller}が産業向けに販売した合計（${formatAmountText(totalOut)}）のうち、${percent.format(normalizeZero(value, 1))}% が${buyer}向けです。`;
    }
    $("#readout-plain").textContent = plainText;
  }

  function renderMatrix() {
    const maximum = metricMaximum();
    for (let r = 0; r < matrixCells.length; r += 1) {
      for (let c = 0; c < matrixCells[r].length; c += 1) {
        const cell = matrixCells[r][c];
        const value = metricValue(r, c);
        const rawValue = data.matrix[r][c];
        const seller = data.sectors[r].name;
        const buyer = data.sectors[c].name;
        cell.style.backgroundColor = cellColor(value, maximum);
        cell.setAttribute("aria-label", `${seller}から${buyer}へ、${formatMetricText(value)}`);
        cell.title = state.mode === "value"
          ? `${seller} → ${buyer}\n${number.format(rawValue)} 百万円`
          : `${seller} → ${buyer}\n${percent.format(normalizeZero(value, 1))}%（${number.format(rawValue)} 百万円）`;
        cell.classList.toggle("selected", r === state.cell.row && c === state.cell.column);
      }
    }

    columnLabels.forEach((label, index) => {
      const active = index === state.sector;
      label.classList.toggle("active", active);
      label.setAttribute("aria-pressed", String(active));
    });
    rowLabels.forEach((label, index) => {
      const active = index === state.sector;
      label.classList.toggle("active", active);
      label.setAttribute("aria-pressed", String(active));
    });

    const descriptions = {
      value: "各部門間の取引額",
      coefficient: "各買い手部門の国内生産額に対する投入係数（aᵢⱼ）",
      input: "各買い手部門の中間投入合計に占める調達元別の割合",
      output: "各売り手部門の中間販売合計に占める販売先別の割合",
    };
    const explainers = {
      value: "取引額：売り手部門から買い手部門へ1年間に販売された原材料・部品・サービスの金額です。規模の大きさを直感的に比べられます。",
      coefficient: "投入係数（レシピ表）：買い手部門が「100円分を生産するために、どの産業から何円分を仕入れているか」を示します。人件費や利益（粗付加価値）も含めた国内生産額が分母です。",
      input: "買い手内構成比：買い手部門が他産業から仕入れる原材料・サービス（中間投入）だけを100%としたときの、調達先シェアです。",
      output: "売り手内構成比：売り手部門が産業向けに販売する中間取引だけを100%としたときの、主な顧客（販売先）シェアです。",
    };
    $("#matrix-description").textContent = descriptions[state.mode];
    $("#mode-explainer").textContent = explainers[state.mode];
    $("#matrix-unit").textContent = state.mode === "value" ? "兆円" : "%";
    $("#legend-max").textContent = state.mode === "value"
      ? `最大 ${formatAmountText(maximum)}`
      : `最大 ${percent.format(normalizeZero(maximum, 1))}%`;
    updateReadout(state.cell.row, state.cell.column);
  }

  function handleCellKeydown(event, row, column) {
    const size = data.sectors.length;
    let nextRow = row;
    let nextCol = column;
    if (event.key === "ArrowUp") nextRow = Math.max(0, row - 1);
    else if (event.key === "ArrowDown") nextRow = Math.min(size - 1, row + 1);
    else if (event.key === "ArrowLeft") nextCol = Math.max(0, column - 1);
    else if (event.key === "ArrowRight") nextCol = Math.min(size - 1, column + 1);
    else if (event.key === "Home") nextCol = 0;
    else if (event.key === "End") nextCol = size - 1;
    else return;

    event.preventDefault();
    const target = matrixCells[nextRow][nextCol];
    target.focus();
  }

  function createMatrix() {
    const matrix = $("#matrix");
    const headerRow = document.createElement("div");
    headerRow.setAttribute("role", "row");
    headerRow.style.display = "contents";

    const corner = document.createElement("div");
    corner.className = "matrix-corner";
    corner.setAttribute("role", "columnheader");
    corner.innerHTML = '<span class="corner-buy">買い手 →</span><span class="corner-sell">売り手 ↓</span>';
    headerRow.append(corner);

    data.sectors.forEach((sector, columnIndex) => {
      const label = document.createElement("button");
      label.type = "button";
      label.className = "column-label";
      label.setAttribute("role", "columnheader");
      label.setAttribute("aria-pressed", "false");
      label.title = `${sector.name}を選択`;
      const text = document.createElement("span");
      text.textContent = sector.name;
      label.append(text);
      label.addEventListener("click", () => selectSector(columnIndex));
      columnLabels.push(label);
      headerRow.append(label);
    });
    matrix.append(headerRow);

    data.sectors.forEach((sector, rowIndex) => {
      const row = document.createElement("div");
      row.setAttribute("role", "row");
      row.style.display = "contents";

      const label = document.createElement("button");
      label.type = "button";
      label.className = "row-label";
      label.setAttribute("role", "rowheader");
      label.setAttribute("aria-pressed", "false");
      label.textContent = sector.name;
      label.addEventListener("click", () => selectSector(rowIndex));
      rowLabels.push(label);
      row.append(label);

      const cellRow = [];
      data.sectors.forEach((buyer, columnIndex) => {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "matrix-cell";
        cell.setAttribute("role", "gridcell");
        cell.dataset.row = String(rowIndex);
        cell.dataset.column = String(columnIndex);
        cell.addEventListener("click", () => {
          state.cell = { row: rowIndex, column: columnIndex };
          renderMatrix();
        });
        cell.addEventListener("mouseenter", () => {
          setCrosshair(rowIndex, columnIndex);
          updateReadout(rowIndex, columnIndex);
        });
        cell.addEventListener("focus", () => {
          setCrosshair(rowIndex, columnIndex);
          updateReadout(rowIndex, columnIndex);
        });
        cell.addEventListener("keydown", (event) => handleCellKeydown(event, rowIndex, columnIndex));
        cellRow.push(cell);
        row.append(cell);
      });
      matrixCells.push(cellRow);
      matrix.append(row);
    });

    matrix.addEventListener("mouseleave", () => {
      setCrosshair(null, null);
      updateReadout(state.cell.row, state.cell.column);
    });
    matrix.addEventListener("focusout", (event) => {
      if (!matrix.contains(event.relatedTarget)) {
        setCrosshair(null, null);
        updateReadout(state.cell.row, state.cell.column);
      }
    });
  }

  function renderRankingList(listEl, noteEl, values, { excludeSelf = false, selectedIndex = -1, emptyNote = "", shortNote = null } = {}) {
    const ranked = values
      .map((value, index) => ({ value, index }))
      .filter((item) => item.value > 0 && (!excludeSelf || item.index !== selectedIndex))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);

    const maximum = ranked[0]?.value || 1;
    listEl.innerHTML = ranked.map((item, rankIndex) => {
      const sectorName = data.sectors[item.index].name;
      const isSelf = item.index === selectedIndex;
      return `
        <li>
          <button type="button" class="rank-button" data-sector="${item.index}" title="${sectorName}に切り替え（${number.format(Math.round(item.value))} 百万円）">
            <span class="rank-number">${String(rankIndex + 1).padStart(2, "0")}</span>
            <span class="rank-name">
              <span class="rank-name-text">${sectorName}</span>
              ${isSelf ? '<span class="self-badge">自部門</span>' : ""}
            </span>
            <span class="rank-track"><span class="rank-bar" style="--width:${(item.value / maximum) * 100}%"></span></span>
            <span class="rank-value">${formatAmountHtml(item.value)}</span>
          </button>
        </li>
      `;
    }).join("");

    if (!noteEl) return;
    if (ranked.length === 0) {
      noteEl.textContent = emptyNote || "該当する中間取引はありません。";
    } else if (ranked.length < 5 && shortNote) {
      noteEl.textContent = shortNote(ranked.length);
    } else {
      noteEl.textContent = "";
    }
  }

  function renderBreakdownChart(container, labels, values, colors) {
    const maximum = Math.max(...values.map((value) => Math.abs(value)), 1);
    container.innerHTML = values.map((value, itemIndex) => `
      <div class="demand-row${value < 0 ? " negative" : ""}" title="${labels[itemIndex]}：${number.format(value)} 百万円">
        <span class="demand-label">${labels[itemIndex]}</span>
        <span class="demand-track"><span class="demand-bar" style="--width:${(Math.abs(value) / maximum) * 100}%;--bar-color:${colors[itemIndex]}"></span></span>
        <span class="demand-value">${formatAmountHtml(value)}</span>
      </div>
    `).join("");
  }

  function renderBreakdowns(index) {
    const stats = data.sectorStats[index];
    $("#demand-sector").textContent = data.sectors[index].name;
    const demandParts = formatAmountParts(stats.finalDemand);
    $("#demand-total").textContent = demandParts.text;
    $("#demand-total-unit").textContent = demandParts.unit;
    renderBreakdownChart(
      $("#demand-chart"),
      data.finalDemandLabels,
      stats.finalDemandItems,
      ["#9ab6a7", "#0c6b53", "#6f9483", "#e4a16b", "#bdc6b8", "#315f70"]
    );
    const importText = stats.imports === 0
      ? "この部門に輸入控除はありません。"
      : `この部門の（控除）輸入は ${formatAmountText(stats.imports)} です。`;
    $("#demand-note").textContent = `${importText} 在庫純増のほか、屑・副産物や政府サービスの販売収入控除などにより負の値になる項目があります（輸入控除前）。`;

    const vaParts = formatAmountParts(stats.valueAdded);
    $("#va-total").textContent = vaParts.text;
    $("#va-total-unit").textContent = vaParts.unit;
    renderBreakdownChart(
      $("#va-chart"),
      data.valueAddedLabels,
      stats.valueAddedItems,
      ["#9ab6a7", "#0c6b53", "#e4a16b", "#5c8675", "#315f70", "#c58264"]
    );
    const gdpEquivalent = stats.valueAdded - stats.consumptionOutsideHouseholds;
    $("#va-note").textContent = `家計外消費支出（${formatAmountText(stats.consumptionOutsideHouseholds)}）を除いた付加価値は ${formatAmountText(gdpEquivalent)} です。（控除）補助金は負値で計上されます。`;
  }

  function renderFlows(index) {
    const sectorName = data.sectors[index].name;
    $("#flows-sector").textContent = sectorName;
    $("#sales-sector").textContent = sectorName;
    $("#purchases-sector").textContent = sectorName;

    renderRankingList(
      $("#sales-ranking"),
      $("#sales-note"),
      data.matrix[index],
      {
        excludeSelf: state.excludeSelf,
        selectedIndex: index,
        emptyNote: state.excludeSelf
          ? "他部門への中間販売はありません。"
          : "中間販売はありません（全額が最終需要に計上されます）。",
        shortNote: (count) => `中間販売があるのは${count}部門のみです（残りは主に最終需要に計上されます）。`,
      }
    );

    renderRankingList(
      $("#purchases-ranking"),
      $("#purchases-note"),
      data.matrix.map((row) => row[index]),
      {
        excludeSelf: state.excludeSelf,
        selectedIndex: index,
        emptyNote: state.excludeSelf
          ? "他部門からの中間調達はありません。"
          : "中間調達はありません。",
        shortNote: (count) => `中間調達があるのは${count}部門のみです。`,
      }
    );
  }

  function quadrantDescription(power, sensitivity) {
    if (power >= 1 && sensitivity >= 1) {
      return "中核・波及型（影響力・感応度とも平均以上）：他産業への波及力が大きく、経済全体の需要変動も受けやすい産業です。";
    }
    if (power >= 1 && sensitivity < 1) {
      return "需要牽引型（影響力＞1・感応度＜1）：原材料調達を通じて他産業を強く牽引する一方、最終需要向けの比率が高い産業です。";
    }
    if (power < 1 && sensitivity >= 1) {
      return "供給基盤型（影響力＜1・感応度＞1）：幅広い産業へ財・サービスを供給し、景気全体の動向に影響を受けやすい基盤産業です。";
    }
    return "独立型（影響力・感応度とも平均未満）：付加価値率が高い、または最終需要向け中心で他産業との中間取引が相対的に少ない産業です。";
  }

  function renderPositionChart(selectedIndex) {
    const svg = $("#position-chart");
    const analysis = data.analysis;
    if (!svg || !analysis) return;

    const width = 420;
    const height = 320;
    const pad = { top: 24, right: 22, bottom: 38, left: 46 };
    const plotW = width - pad.left - pad.right;
    const plotH = height - pad.top - pad.bottom;

    const xMin = 0.72;
    const xMax = 1.24;
    const yMin = 0.50;
    const yMax = 2.15;

    const xScale = (val) => pad.left + ((val - xMin) / (xMax - xMin)) * plotW;
    const yScale = (val) => pad.top + ((yMax - val) / (yMax - yMin)) * plotH;

    const refX = xScale(1);
    const refY = yScale(1);

    const labelOffsets = {
      "01": { dx: 8, dy: -4, anchor: "start" },
      "02": { dx: 8, dy: 4, anchor: "start" },
      "03": { dx: -8, dy: 4, anchor: "end" },
      "04": { dx: 8, dy: 8, anchor: "start" },
      "05": { dx: 8, dy: 5, anchor: "start" },
      "06": { dx: -8, dy: -4, anchor: "end" },
      "07": { dx: 0, dy: -10, anchor: "middle" },
      "08": { dx: 8, dy: 4, anchor: "start" },
      "09": { dx: 8, dy: 4, anchor: "start" },
      "10": { dx: 8, dy: -5, anchor: "start" },
      "11": { dx: -8, dy: 4, anchor: "end" },
      "12": { dx: 8, dy: 4, anchor: "start" },
      "13": { dx: 8, dy: 4, anchor: "start" },
    };

    const xTicks = [0.8, 0.9, 1.0, 1.1, 1.2];
    const yTicks = [0.5, 1.0, 1.5, 2.0];

    const parts = [
      `<line class="scatter-axis-line" x1="${pad.left}" y1="${pad.top + plotH}" x2="${pad.left + plotW}" y2="${pad.top + plotH}" />`,
      `<line class="scatter-axis-line" x1="${pad.left}" y1="${pad.top}" x2="${pad.left}" y2="${pad.top + plotH}" />`,
      `<line class="scatter-ref-line" x1="${refX}" y1="${pad.top}" x2="${refX}" y2="${pad.top + plotH}" />`,
      `<line class="scatter-ref-line" x1="${pad.left}" y1="${refY}" x2="${pad.left + plotW}" y2="${refY}" />`,
      `<text class="scatter-quadrant" x="${pad.left + plotW - 4}" y="${pad.top + 13}" text-anchor="end">中核・波及型</text>`,
      `<text class="scatter-quadrant" x="${pad.left + 6}" y="${pad.top + 13}" text-anchor="start">供給基盤型</text>`,
      `<text class="scatter-quadrant" x="${pad.left + plotW - 4}" y="${pad.top + plotH - 6}" text-anchor="end">需要牽引型</text>`,
      `<text class="scatter-quadrant" x="${pad.left + 6}" y="${pad.top + plotH - 6}" text-anchor="start">独立型</text>`,
      ...xTicks.map((tick) => {
        const x = xScale(tick);
        return `<text class="scatter-axis-text" x="${x}" y="${pad.top + plotH + 15}" text-anchor="middle">${tick.toFixed(1)}</text>`;
      }),
      ...yTicks.map((tick) => {
        const y = yScale(tick);
        return `<text class="scatter-axis-text" x="${pad.left - 8}" y="${y + 3}" text-anchor="end">${tick.toFixed(1)}</text>`;
      }),
      `<text class="scatter-axis-text" x="${pad.left + plotW / 2}" y="${height - 5}" text-anchor="middle">影響力係数（他産業への波及力 →）</text>`,
      `<text class="scatter-axis-text" transform="translate(13 ${pad.top + plotH / 2}) rotate(-90)" text-anchor="middle">感応度係数（他産業からの影響 →）</text>`,
    ];

    const order = data.sectors
      .map((_, idx) => idx)
      .sort((a, b) => (a === selectedIndex ? 1 : b === selectedIndex ? -1 : a - b));

    order.forEach((idx) => {
      const sector = data.sectors[idx];
      const power = analysis.powerOfDispersion[idx];
      const sensitivity = analysis.sensitivityOfDispersion[idx];
      const cx = xScale(power);
      const cy = yScale(sensitivity);
      const active = idx === selectedIndex;
      const offset = labelOffsets[sector.code] || { dx: 8, dy: 4, anchor: "start" };
      const radius = active ? 6.5 : 4.5;
      parts.push(`
        <g class="scatter-point${active ? " active" : ""}" data-sector="${idx}" tabindex="0" role="button" aria-label="${sector.name}：影響力係数 ${twoDecimal.format(power)}、感応度係数 ${twoDecimal.format(sensitivity)}">
          <title>${sector.name}&#10;影響力係数：${twoDecimal.format(power)}&#10;感応度係数：${twoDecimal.format(sensitivity)}&#10;生産波及倍率：${twoDecimal.format(analysis.multipliers[idx])}倍</title>
          <circle class="scatter-dot" cx="${cx}" cy="${cy}" r="${radius}" />
          <text class="scatter-label" x="${cx + offset.dx}" y="${cy + offset.dy}" text-anchor="${offset.anchor}">${sector.name}</text>
        </g>
      `);
    });

    svg.innerHTML = parts.join("");

    const power = analysis.powerOfDispersion[selectedIndex];
    const sensitivity = analysis.sensitivityOfDispersion[selectedIndex];
    $("#position-summary").textContent = `${data.sectors[selectedIndex].name}：${quadrantDescription(power, sensitivity)}`;
  }

  function formatRippleHtml(millions) {
    if (Math.abs(millions) >= 1000000) {
      return `${twoDecimal.format(normalizeZero(millions / 1000000, 2))}<small>兆円</small>`;
    }
    if (Math.abs(millions) >= 100) {
      return `${number.format(normalizeZero(Math.round(millions / 100), 0))}<small>億円</small>`;
    }
    return `${number.format(Math.round(millions))}<small>百万円</small>`;
  }

  function renderRipple(index) {
    const analysis = data.analysis;
    if (!analysis) return;

    const sectorName = data.sectors[index].name;
    const multiplier = analysis.multipliers[index];
    const power = analysis.powerOfDispersion[index];
    const sensitivity = analysis.sensitivityOfDispersion[index];
    const importCoeff = analysis.importCoefficients[index];
    const inducedBySector = analysis.leontiefInverse.map((row) => row[index] * state.shock);
    const totalInduced = state.shock * multiplier;
    const indirectInduced = Math.max(0, totalInduced - state.shock);

    $("#ripple-sector").textContent = sectorName;
    $("#ripple-total").innerHTML = formatRippleHtml(totalInduced);
    $("#ripple-multiplier").textContent = `波及倍率 ${twoDecimal.format(multiplier)}倍（平均 ${twoDecimal.format(analysis.averageMultiplier)}倍）`;
    $("#ripple-indirect").innerHTML = formatRippleHtml(indirectInduced);
    $("#ripple-direct").textContent = `直接効果 ${formatAmountText(state.shock)}`;
    $("#ripple-power").textContent = twoDecimal.format(power);
    $("#ripple-power-note").textContent = power >= 1 ? "平均より高い波及力" : "平均より穏やかな波及力";
    $("#ripple-sensitivity").textContent = twoDecimal.format(sensitivity);
    $("#ripple-sensitivity-note").textContent = sensitivity >= 1 ? "平均より高い感応度" : "平均より低い感応度";

    renderRankingList(
      $("#ripple-ranking"),
      null,
      inducedBySector,
      { excludeSelf: false, selectedIndex: index }
    );

    $("#ripple-note").textContent = `${sectorName}の輸入係数は ${percent.format(importCoeff * 100)}% です。国産品への最終需要（または輸出）が ${formatAmountText(state.shock)} 増えた際の、輸入漏出控除後の国内生産誘発額を示します。`;
    renderPositionChart(index);
  }

  function selectSector(index) {
    state.sector = index;
    const sector = data.sectors[index];
    const stats = data.sectorStats[index];

    $("#sector-select").value = String(index);
    $("#focus-code").textContent = sector.code;
    $("#focus-name").textContent = sector.name;
    $("#focus-output").textContent = trillion(stats.output);
    $("#focus-inputs").textContent = formatAmountText(stats.intermediateInputs);
    $("#focus-value-added").textContent = formatAmountText(stats.valueAdded);
    $("#focus-sales").textContent = formatAmountText(stats.intermediateSales);
    $("#focus-demand").textContent = formatAmountText(stats.finalDemand);
    $("#focus-imports").textContent = formatAmountText(stats.imports);

    const inputShare = stats.output ? (stats.intermediateInputs / stats.output) * 100 : 0;
    const valueShare = stats.output ? (stats.valueAdded / stats.output) * 100 : 0;
    $("#production-bar").innerHTML = `<span style="width:${inputShare}%"></span><span style="width:${valueShare}%"></span>`;
    $("#input-share").textContent = `${percent.format(normalizeZero(inputShare, 1))}%`;
    $("#value-share").textContent = `${percent.format(normalizeZero(valueShare, 1))}%`;

    renderFlows(index);
    renderBreakdowns(index);
    renderRipple(index);
    renderMatrix();
  }

  function bindInteractiveDelegation() {
    ["#sales-ranking", "#purchases-ranking", "#ripple-ranking"].forEach((selector) => {
      const list = $(selector);
      if (!list) return;
      list.addEventListener("click", (event) => {
        const button = event.target.closest("[data-sector]");
        if (!button) return;
        selectSector(Number(button.dataset.sector));
      });
    });

    const scatter = $("#position-chart");
    if (scatter) {
      scatter.addEventListener("click", (event) => {
        const point = event.target.closest("[data-sector]");
        if (!point) return;
        selectSector(Number(point.dataset.sector));
      });
      scatter.addEventListener("keydown", (event) => {
        if (event.key !== "Enter" && event.key !== " ") return;
        const point = event.target.closest("[data-sector]");
        if (!point) return;
        event.preventDefault();
        selectSector(Number(point.dataset.sector));
      });
    }
  }

  function resolveInitialSector() {
    const params = new URLSearchParams(window.location.search);
    const code = params.get("sector");
    if (!code) return state.sector;
    const match = data.sectors.findIndex((sector) => sector.code === code || sector.name === code);
    return match >= 0 ? match : state.sector;
  }

  function initialize() {
    $("#total-output").textContent = trillion(data.totals.output);
    $("#total-intermediate").textContent = trillion(data.totals.intermediateTransactions);
    $("#total-demand").textContent = trillion(data.totals.finalDemand);
    $("#total-value-added").textContent = trillion(data.totals.valueAdded);
    $("#total-demand-note").textContent = `輸入控除前（控除輸入 ${formatAmountText(data.totals.imports)}）`;
    $("#total-va-note").textContent = `GDP相当 ${formatAmountText(data.totals.gdp)}＋家計外消費 ${formatAmountText(data.totals.consumptionOutsideHouseholds)}`;
    $("#map-intermediate").textContent = formatAmountText(data.totals.intermediateTransactions);
    $("#map-fd").textContent = formatAmountText(data.totals.finalDemand);
    $("#map-imports").textContent = `家計・政府・投資・輸出から（控除）輸入 ${formatAmountText(data.totals.imports)} を差し引き`;
    $("#map-va").textContent = formatAmountText(data.totals.valueAdded);
    $("#map-gdp").textContent = `雇用者所得・営業余剰など（GDP相当 ${formatAmountText(data.totals.gdp)}）`;
    $("#map-output").textContent = formatAmountText(data.totals.output);

    $$("[data-case-sector]").forEach((card) => {
      card.addEventListener("click", () => {
        const sectorIdx = Number(card.dataset.caseSector);
        if (card.dataset.caseCell) {
          const [r, c] = card.dataset.caseCell.split(",").map(Number);
          state.cell = { row: r, column: c };
        }
        selectSector(sectorIdx);
        const target = card.dataset.caseTarget ? $(card.dataset.caseTarget) : null;
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      });
    });

    data.sectors.forEach((sector, index) => {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = `${sector.code} ${sector.name}`;
      $("#sector-select").append(option);
    });
    $("#sector-select").addEventListener("change", (event) => selectSector(Number(event.target.value)));

    $$("[data-mode]").forEach((button) => {
      button.addEventListener("click", () => {
        state.mode = button.dataset.mode;
        $$("[data-mode]").forEach((item) => {
          const active = item === button;
          item.classList.toggle("active", active);
          item.setAttribute("aria-pressed", String(active));
        });
        renderMatrix();
      });
    });

    $("#exclude-self").addEventListener("change", (event) => {
      state.excludeSelf = event.target.checked;
      renderFlows(state.sector);
    });

    $$("[data-shock]").forEach((button) => {
      button.addEventListener("click", () => {
        state.shock = Number(button.dataset.shock);
        $$("[data-shock]").forEach((item) => {
          const active = item === button;
          item.classList.toggle("active", active);
          item.setAttribute("aria-pressed", String(active));
        });
        renderRipple(state.sector);
      });
    });

    const maximum = Math.max(...data.matrix.flat());
    $("#hero-matrix").innerHTML = data.matrix.flat().map((value) => {
      const opacity = value <= 0 ? 0.08 : 0.15 + Math.sqrt(value / maximum) * 0.85;
      return `<i style="opacity:${opacity}"></i>`;
    }).join("");

    createMatrix();
    bindInteractiveDelegation();
    selectSector(resolveInitialSector());
  }

  initialize();
})();
