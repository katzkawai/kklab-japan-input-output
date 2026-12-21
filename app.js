(() => {
  "use strict";

  const data = window.IO_DATA;
  if (!data) return;

  const state = { sector: 2, mode: "value", cell: { row: 2, column: 3 } };
  const number = new Intl.NumberFormat("ja-JP", { maximumFractionDigits: 0 });
  const decimal = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const percent = new Intl.NumberFormat("ja-JP", { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const $ = (selector) => document.querySelector(selector);
  const $$ = (selector) => [...document.querySelectorAll(selector)];
  const trillion = (value) => decimal.format(value / 1000000);

  function metricValue(row, column) {
    const value = data.matrix[row][column];
    if (state.mode === "input") {
      const total = data.sectorStats[column].intermediateInputs;
      return total ? value / total * 100 : 0;
    }
    if (state.mode === "output") {
      const total = data.sectorStats[row].intermediateSales;
      return total ? value / total * 100 : 0;
    }
    return value;
  }

  function metricMaximum() {
    let maximum = 0;
    data.matrix.forEach((row, rowIndex) => {
      row.forEach((value, columnIndex) => {
        maximum = Math.max(maximum, metricValue(rowIndex, columnIndex));
      });
    });
    return maximum;
  }

  function cellColor(value, maximum) {
    if (value <= 0) return "#f1f3ef";
    const intensity = Math.max(0.055, Math.sqrt(value / maximum));
    const start = [239, 243, 237];
    const end = [8, 105, 79];
    const rgb = start.map((channel, index) => Math.round(channel + (end[index] - channel) * intensity));
    return `rgb(${rgb.join(",")})`;
  }

  function formatMetric(value) {
    return state.mode === "value" ? `${trillion(value)} 兆円` : `${percent.format(value)}%`;
  }

  function updateReadout(row, column) {
    const seller = data.sectors[row].name;
    const buyer = data.sectors[column].name;
    const value = metricValue(row, column);
    const readout = $("#cell-readout");
    const labels = {
      value: "部門間取引額",
      input: `${buyer}の中間投入に占める割合`,
      output: `${seller}の中間販売に占める割合`,
    };
    readout.querySelector("small").textContent = labels[state.mode];
    readout.querySelector("strong").textContent = `${seller} → ${buyer}`;
    readout.querySelector("output").innerHTML = state.mode === "value"
      ? `${trillion(value)}<small>兆円</small>`
      : `${percent.format(value)}<small>%</small>`;
  }

  function renderMatrix() {
    const maximum = metricMaximum();
    $$(".matrix-cell").forEach((cell) => {
      const row = Number(cell.dataset.row);
      const column = Number(cell.dataset.column);
      const value = metricValue(row, column);
      cell.style.backgroundColor = cellColor(value, maximum);
      cell.setAttribute(
        "aria-label",
        `${data.sectors[row].name}から${data.sectors[column].name}へ、${formatMetric(value)}`
      );
      cell.classList.toggle("selected", row === state.cell.row && column === state.cell.column);
    });
    $$(".column-label").forEach((label, index) => label.classList.toggle("active", index === state.sector));
    $$(".row-label").forEach((label, index) => label.classList.toggle("active", index === state.sector));
    const descriptions = {
      value: "各部門間の取引額",
      input: "各買い手部門の中間投入に占める調達元別の割合",
      output: "各売り手部門の中間販売に占める販売先別の割合",
    };
    $("#matrix-description").textContent = descriptions[state.mode];
    $("#matrix-unit").textContent = state.mode === "value" ? "兆円" : "%";
    $("#legend-max").textContent = state.mode === "value"
      ? `最大 ${trillion(maximum)} 兆円`
      : `最大 ${percent.format(maximum)}%`;
    updateReadout(state.cell.row, state.cell.column);
  }

  function createMatrix() {
    const matrix = $("#matrix");
    const corner = document.createElement("div");
    corner.className = "matrix-corner";
    corner.innerHTML = '<span class="corner-buy">買い手 →</span><span class="corner-sell">売り手 ↓</span>';
    matrix.append(corner);

    data.sectors.forEach((sector) => {
      const label = document.createElement("div");
      label.className = "column-label";
      label.setAttribute("role", "columnheader");
      const text = document.createElement("span");
      text.textContent = sector.name;
      label.append(text);
      matrix.append(label);
    });

    data.sectors.forEach((sector, rowIndex) => {
      const row = document.createElement("div");
      row.setAttribute("role", "row");
      row.style.display = "contents";
      const label = document.createElement("button");
      label.type = "button";
      label.className = "row-label";
      label.setAttribute("role", "rowheader");
      label.textContent = sector.name;
      label.addEventListener("click", () => selectSector(rowIndex));
      row.append(label);

      data.sectors.forEach((buyer, columnIndex) => {
        const cell = document.createElement("button");
        cell.type = "button";
        cell.className = "matrix-cell";
        cell.setAttribute("role", "gridcell");
        cell.dataset.row = rowIndex;
        cell.dataset.column = columnIndex;
        cell.title = `${sector.name} → ${buyer.name}\n${number.format(data.matrix[rowIndex][columnIndex])} 百万円`;
        cell.addEventListener("click", () => {
          state.cell = { row: rowIndex, column: columnIndex };
          renderMatrix();
        });
        cell.addEventListener("mouseenter", () => updateReadout(rowIndex, columnIndex));
        cell.addEventListener("focus", () => updateReadout(rowIndex, columnIndex));
        row.append(cell);
      });
      matrix.append(row);
    });

    matrix.addEventListener("mouseleave", () => updateReadout(state.cell.row, state.cell.column));
  }

  function rankingMarkup(values) {
    const ranked = values
      .map((value, index) => ({ value, index }))
      .sort((a, b) => b.value - a.value)
      .slice(0, 5);
    const maximum = ranked[0].value || 1;
    return ranked.map((item, index) => `
      <li>
        <span class="rank-number">${String(index + 1).padStart(2, "0")}</span>
        <span class="rank-name" title="${data.sectors[item.index].name}">${data.sectors[item.index].name}</span>
        <span class="rank-track"><span class="rank-bar" style="--width:${item.value / maximum * 100}%"></span></span>
        <span class="rank-value">${trillion(item.value)}<small>兆円</small></span>
      </li>
    `).join("");
  }

  function renderDemand(index) {
    const stats = data.sectorStats[index];
    const maximum = Math.max(...stats.finalDemandItems.map((value) => Math.abs(value)), 1);
    const colors = ["#9ab6a7", "#0c6b53", "#6f9483", "#e4a16b", "#bdc6b8", "#315f70"];
    $("#demand-total").textContent = trillion(stats.finalDemand);
    $("#demand-chart").innerHTML = stats.finalDemandItems.map((value, itemIndex) => `
      <div class="demand-row${value < 0 ? " negative" : ""}">
        <span class="demand-label">${data.finalDemandLabels[itemIndex]}</span>
        <span class="demand-track"><span class="demand-bar" style="--width:${Math.abs(value) / maximum * 100}%;--bar-color:${colors[itemIndex]}"></span></span>
        <span class="demand-value">${trillion(value)}</span>
      </div>
    `).join("");
  }

  function selectSector(index) {
    state.sector = index;
    const sector = data.sectors[index];
    const stats = data.sectorStats[index];
    $("#sector-select").value = String(index);
    $("#focus-code").textContent = sector.code;
    $("#focus-name").textContent = sector.name;
    $("#focus-output").textContent = trillion(stats.output);
    $("#focus-inputs").textContent = `${trillion(stats.intermediateInputs)} 兆円`;
    $("#focus-value-added").textContent = `${trillion(stats.valueAdded)} 兆円`;
    $("#focus-sales").textContent = `${trillion(stats.intermediateSales)} 兆円`;
    $("#focus-demand").textContent = `${trillion(stats.finalDemand)} 兆円`;
    $("#flows-sector").textContent = sector.name;
    $("#sales-sector").textContent = sector.name;
    $("#purchases-sector").textContent = sector.name;
    $("#demand-sector").textContent = sector.name;
    $("#sales-ranking").innerHTML = rankingMarkup(data.matrix[index]);
    $("#purchases-ranking").innerHTML = rankingMarkup(data.matrix.map((row) => row[index]));

    const inputShare = stats.output ? stats.intermediateInputs / stats.output * 100 : 0;
    const valueShare = stats.output ? stats.valueAdded / stats.output * 100 : 0;
    $("#production-bar").innerHTML = `<span style="width:${inputShare}%"></span><span style="width:${valueShare}%"></span>`;
    $("#input-share").textContent = `${percent.format(inputShare)}%`;
    $("#value-share").textContent = `${percent.format(valueShare)}%`;
    renderDemand(index);
    renderMatrix();
  }

  function initialize() {
    $("#total-output").textContent = trillion(data.totals.output);
    $("#total-intermediate").textContent = trillion(data.totals.intermediateTransactions);
    $("#total-demand").textContent = trillion(data.totals.finalDemand);
    $("#total-value-added").textContent = trillion(data.totals.valueAdded);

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

    const maximum = Math.max(...data.matrix.flat());
    $("#hero-matrix").innerHTML = data.matrix.flat().map((value) => {
      const opacity = value <= 0 ? 0.08 : 0.15 + Math.sqrt(value / maximum) * 0.85;
      return `<i style="opacity:${opacity}"></i>`;
    }).join("");

    createMatrix();
    selectSector(state.sector);
  }

  initialize();
})();
