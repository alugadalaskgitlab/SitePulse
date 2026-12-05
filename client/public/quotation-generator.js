(function (root) {
  "use strict";

  var STAGES = {
    plant: { mixing: true, transport: false, spraying: false, paving: false },
    delivered: { mixing: true, transport: true, spraying: false, paving: false },
    laid: { mixing: true, transport: true, spraying: false, paving: true },
    allIn: { mixing: true, transport: true, spraying: true, paving: true },
  };

  function makeVariant(savedMix, binderPct) {
    var originalBinder = Number(savedMix && savedMix.binderPct);
    var nextBinder = Number(binderPct);
    var denominator = 100 - originalBinder;
    if (!savedMix || !savedMix.fractions || !Number.isFinite(nextBinder) ||
        nextBinder < 0 || nextBinder >= 100 || denominator <= 0) {
      throw new Error("Enter a valid bitumen percentage.");
    }
    var fractionScale = (100 - nextBinder) / denominator;
    var fractions = {};
    Object.keys(savedMix.fractions).forEach(function (key) {
      fractions[key] = Number(savedMix.fractions[key] || 0) * fractionScale;
    });
    return Object.assign({}, savedMix, { binderPct: nextBinder, fractions: fractions });
  }

  function rateAtScope(computeRate, scopeState, stage, mix, transPerMT) {
    var selected = STAGES[stage];
    if (typeof computeRate !== "function" || !scopeState || !scopeState.groups || !selected) {
      throw new Error("The saved estimate rate engine is not ready.");
    }
    var original = Object.assign({}, scopeState.groups);
    try {
      Object.keys(scopeState.groups).forEach(function (key) { delete scopeState.groups[key]; });
      Object.assign(scopeState.groups, selected);
      return computeRate(mix, { transPerMT: transPerMT });
    } finally {
      Object.keys(scopeState.groups).forEach(function (key) { delete scopeState.groups[key]; });
      Object.assign(scopeState.groups, original);
    }
  }

  function transportPerMT(leadKm, ratePerKmLoad, payloadMT, returnTrip) {
    var lead = Number(leadKm) || 0;
    var rate = Number(ratePerKmLoad) || 0;
    var payload = Number(payloadMT) || 0;
    return payload > 0 ? lead * (returnTrip ? 1 : 2) * rate / payload : 0;
  }

  function ratePerArea(perMT, thicknessMm, density, includedCoatsPerSqm) {
    return Number(perMT) * (Number(thicknessMm) / 1000) * Number(density) +
      (Number(includedCoatsPerSqm) || 0);
  }

  function stableValue(value) {
    if (Array.isArray(value)) return value.map(stableValue);
    if (!value || typeof value !== "object") return value;
    return Object.keys(value).sort().reduce(function (result, key) {
      result[key] = stableValue(value[key]);
      return result;
    }, {});
  }

  function stateMatches(current, saved) {
    try {
      return JSON.stringify(stableValue(current)) === JSON.stringify(stableValue(saved));
    } catch (_) {
      return false;
    }
  }

  root.QuotationGenerator = {
    makeVariant: makeVariant,
    rateAtScope: rateAtScope,
    transportPerMT: transportPerMT,
    ratePerArea: ratePerArea,
    stateMatches: stateMatches,
  };
})(window);
