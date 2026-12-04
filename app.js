'use strict';

let graph = null;
let nodesById = new Map();
let participantName = '';
let currentNodeId = null;
let enteredAt = null;
let visitNumber = 0;
let visitLog = [];
let experimentFinished = false;
let csvObjectUrl = null;

const elements = {
  loadingPanel: document.getElementById('loading-panel'),
  errorPanel: document.getElementById('error-panel'),
  errorList: document.getElementById('error-list'),
  loadHelp: document.getElementById('load-help'),
  participantPanel: document.getElementById('participant-panel'),
  participantForm: document.getElementById('participant-form'),
  participantName: document.getElementById('participant-name'),
  startButton: document.getElementById('start-button'),
  experimentPanel: document.getElementById('experiment-panel'),
  currentNodeLabel: document.getElementById('current-node-label'),
  currentNodeId: document.getElementById('current-node-id'),
  experimentMeta: document.getElementById('experiment-meta'),
  choices: document.getElementById('choices'),
  choiceHeading: document.getElementById('choice-heading'),
  finishedMessage: document.getElementById('finished-message'),
  downloadAgain: document.getElementById('download-again'),
  mapStatus: document.getElementById('map-status')
};

function nonEmptyString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/**
 * Validate the adjacency-list JSON before allowing the experiment to start.
 * Parallel passages between the same two nodes are allowed when they have
 * different edge IDs. An edge ID itself must identify exactly one passage.
 */
function validateGraph(data) {
  const errors = [];

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { errors: ['The JSON root must be an object.'] };
  }

  if (!nonEmptyString(data.startNode)) errors.push('"startNode" must be a non-empty node ID.');
  if (!nonEmptyString(data.goalNode)) errors.push('"goalNode" must be a non-empty node ID.');
  if (!Array.isArray(data.nodes) || data.nodes.length === 0) {
    errors.push('"nodes" must be a non-empty array.');
    return { errors };
  }

  const ids = new Set();
  const nodeById = new Map();

  // First pass: validate node objects and collect IDs.
  data.nodes.forEach((node, index) => {
    const where = `nodes[${index}]`;
    if (!node || typeof node !== 'object' || Array.isArray(node)) {
      errors.push(`${where} must be an object.`);
      return;
    }
    if (!nonEmptyString(node.nodeId)) {
      errors.push(`${where}.nodeId must be a non-empty string.`);
    } else if (ids.has(node.nodeId)) {
      errors.push(`Duplicate nodeId: "${node.nodeId}".`);
    } else {
      ids.add(node.nodeId);
      nodeById.set(node.nodeId, node);
    }
    if (!nonEmptyString(node.nodeLabel)) {
      errors.push(`${where}.nodeLabel must be a non-empty string.`);
    }
    if (!Array.isArray(node.neighbours)) {
      errors.push(`${where}.neighbours must be an array.`);
    }
  });

  if (nonEmptyString(data.startNode) && !ids.has(data.startNode)) {
    errors.push(`startNode "${data.startNode}" does not exist in nodes.`);
  }
  if (nonEmptyString(data.goalNode) && !ids.has(data.goalNode)) {
    errors.push(`goalNode "${data.goalNode}" does not exist in nodes.`);
  }
  if (nonEmptyString(data.startNode) && data.startNode === data.goalNode) {
    errors.push('startNode and goalNode must be different for this experiment.');
  }

  // Keep each directed adjacency entry so reciprocal entries can be checked.
  const directedEntries = new Map();
  const edgeDefinitions = new Map();
  const adjacencyForReachability = new Map();

  data.nodes.forEach((node) => {
    if (!node || typeof node !== 'object' || !nonEmptyString(node.nodeId) || !Array.isArray(node.neighbours)) return;
    const fromId = node.nodeId;
    const seenEdgeIdsAtNode = new Set();
    adjacencyForReachability.set(fromId, []);

    node.neighbours.forEach((neighbour, neighbourIndex) => {
      const where = `Node "${fromId}", neighbours[${neighbourIndex}]`;
      if (!neighbour || typeof neighbour !== 'object' || Array.isArray(neighbour)) {
        errors.push(`${where} must be an object.`);
        return;
      }

      const { nodeId: toId, edgeId, edgeLabel } = neighbour;
      if (!nonEmptyString(toId)) errors.push(`${where}.nodeId must be a non-empty string.`);
      else if (!ids.has(toId)) errors.push(`${where} references unknown nodeId "${toId}".`);
      else if (toId === fromId) errors.push(`${where} is a self-loop; self-connections are not supported.`);

      if (!nonEmptyString(edgeId)) errors.push(`${where}.edgeId must be a non-empty string.`);
      if (!nonEmptyString(edgeLabel)) errors.push(`${where}.edgeLabel must be a non-empty string.`);
      if (!nonEmptyString(toId) || !nonEmptyString(edgeId) || !nonEmptyString(edgeLabel)) return;

      if (seenEdgeIdsAtNode.has(edgeId)) {
        errors.push(`Node "${fromId}" lists edgeId "${edgeId}" more than once.`);
      }
      seenEdgeIdsAtNode.add(edgeId);

      const directedKey = `${fromId}\u0000${edgeId}`;
      if (directedEntries.has(directedKey)) {
        errors.push(`Duplicate adjacency: node "${fromId}" lists edgeId "${edgeId}" more than once.`);
      } else {
        directedEntries.set(directedKey, { fromId, toId, edgeId, edgeLabel });
      }

      if (ids.has(toId)) adjacencyForReachability.get(fromId)?.push(toId);

      // One edge ID must always identify the same unordered endpoint pair and label.
      const pair = [fromId, toId].sort();
      const existing = edgeDefinitions.get(edgeId);
      if (!existing) {
        edgeDefinitions.set(edgeId, { pair, edgeLabel });
      } else if (existing.pair[0] !== pair[0] || existing.pair[1] !== pair[1]) {
        errors.push(`edgeId "${edgeId}" is reused for different node pairs.`);
      } else if (existing.edgeLabel !== edgeLabel) {
        errors.push(`edgeId "${edgeId}" has inconsistent edgeLabel values.`);
      }
    });
  });

  // Every A -> B entry must have exactly one matching B -> A entry.
  for (const entry of directedEntries.values()) {
    const reverseKey = `${entry.toId}\u0000${entry.edgeId}`;
    const reverse = directedEntries.get(reverseKey);
    if (!reverse) {
      errors.push(`Missing reciprocal entry for edge "${entry.edgeId}": "${entry.toId}" must link back to "${entry.fromId}".`);
    } else {
      if (reverse.toId !== entry.fromId) {
        errors.push(`Reciprocal entry for edge "${entry.edgeId}" points to the wrong node.`);
      }
      if (reverse.edgeLabel !== entry.edgeLabel) {
        errors.push(`Reciprocal entries for edge "${entry.edgeId}" have different labels.`);
      }
    }
  }

  // Check that the goal can be reached from the start.
  if (ids.has(data.startNode) && ids.has(data.goalNode)) {
    const visited = new Set([data.startNode]);
    const queue = [data.startNode];
    for (let cursor = 0; cursor < queue.length; cursor += 1) {
      const here = queue[cursor];
      for (const next of (adjacencyForReachability.get(here) || [])) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
    if (!visited.has(data.goalNode)) {
      errors.push(`Goal node "${data.goalNode}" is not reachable from start node "${data.startNode}".`);
    }
  }

  return { errors, nodeById };
}

function showValidationErrors(errors, isLoadError = false) {
  elements.loadingPanel.hidden = true;
  elements.participantPanel.hidden = true;
  elements.experimentPanel.hidden = true;
  elements.errorPanel.hidden = false;
  elements.errorList.replaceChildren();
  errors.forEach((message) => {
    const item = document.createElement('li');
    item.textContent = message;
    elements.errorList.appendChild(item);
  });
  elements.loadHelp.hidden = !isLoadError;
  if (isLoadError) {
    elements.loadHelp.textContent = 'The app loads graph.json with fetch(), so it must be served from a local web server or hosted website. Do not open index.html directly as a file. See README.md for the one-command local server instructions.';
  }
  elements.mapStatus.textContent = 'Map invalid or unavailable';
}

async function loadAndValidateMap() {
  try {
    const response = await fetch('./data/graph.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`Could not load graph.json (HTTP ${response.status}).`);
    const data = await response.json();
    const result = validateGraph(data);

    if (result.errors.length > 0) {
      showValidationErrors(result.errors);
      return;
    }

    graph = data;
    nodesById = result.nodeById;
    elements.loadingPanel.hidden = true;
    elements.participantPanel.hidden = false;
    elements.mapStatus.textContent = `Map valid · ${graph.nodes.length} nodes · start: ${graph.startNode} · goal: ${graph.goalNode}`;
    elements.participantName.focus({ preventScroll: true });
  } catch (error) {
    showValidationErrors([error.message || 'An unexpected error occurred while loading the map.'], true);
  }
}

function renderCurrentNode() {
  const node = nodesById.get(currentNodeId);
  elements.currentNodeLabel.textContent = node.nodeLabel;
  elements.currentNodeId.textContent = node.nodeId;
}

function renderChoices() {
  const currentNode = nodesById.get(currentNodeId);
  elements.choices.replaceChildren();

  currentNode.neighbours.forEach((neighbour) => {
    const destination = nodesById.get(neighbour.nodeId);
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'choice-button';

    const label = document.createElement('span');
    label.className = 'choice-text';
    label.textContent = `${neighbour.edgeLabel} ---> ${destination.nodeLabel}`;

    const arrow = document.createElement('span');
    arrow.className = 'arrow';
    arrow.setAttribute('aria-hidden', 'true');
    arrow.textContent = '›';

    button.append(label, arrow);
    button.addEventListener('click', () => moveToNeighbour(neighbour));
    elements.choices.appendChild(button);
  });
}

function startExperiment() {
  participantName = elements.participantName.value.trim();
  if (!participantName) {
    elements.participantName.focus();
    return;
  }

  currentNodeId = graph.startNode;
  enteredAt = performance.now();
  visitNumber = 0;
  visitLog = [];
  experimentFinished = false;

  elements.participantPanel.hidden = true;
  elements.experimentPanel.hidden = false;
  elements.finishedMessage.hidden = true;
  elements.choices.hidden = false;
  elements.choiceHeading.hidden = false;
  elements.experimentMeta.textContent = `Participant: ${participantName}`;
  renderCurrentNode();
  renderChoices();
}

function moveToNeighbour(neighbour) {
  if (experimentFinished || currentNodeId === null || enteredAt === null) return;

  // Guard against a stale or tampered button event.
  const currentNode = nodesById.get(currentNodeId);
  const isCurrentNeighbour = currentNode.neighbours.some((candidate) =>
    candidate.nodeId === neighbour.nodeId && candidate.edgeId === neighbour.edgeId
  );
  if (!isCurrentNeighbour) return;

  const now = performance.now();
  const elapsedSeconds = Math.max(0, (now - enteredAt) / 1000);
  const destination = nodesById.get(neighbour.nodeId);

  visitNumber += 1;
  visitLog.push({
    participantName,
    visit: visitNumber,
    vertexId: currentNode.nodeId,
    vertexLabel: currentNode.nodeLabel,
    durationSeconds: Number(elapsedSeconds.toFixed(3)),
    edgeId: neighbour.edgeId,
    edgeLabel: neighbour.edgeLabel,
    nextNodeId: destination.nodeId,
    nextNodeLabel: destination.nodeLabel
  });

  currentNodeId = destination.nodeId;
  enteredAt = now;
  renderCurrentNode();

  if (currentNodeId === graph.goalNode) {
    finishExperiment();
    return;
  }

  renderChoices();
}

function csvCell(value) {
  let text = String(value ?? '');
  // Prefix spreadsheet formula-like values to reduce CSV formula-injection risk.
  if (/^[\s]*[=+@]/.test(text) || /^[\s]*-/.test(text)) text = `'${text}`;
  return `"${text.replace(/"/g, '""')}"`;
}

function makeCsv(rows) {
  const columns = [
    'participantName',
    'visit',
    'vertexId',
    'vertexLabel',
    'durationSeconds',
    'edgeId',
    'edgeLabel',
    'nextNodeId',
    'nextNodeLabel'
  ];
  const lines = [columns.map(csvCell).join(',')];
  rows.forEach((row) => {
    lines.push(columns.map((column) => csvCell(row[column])).join(','));
  });
  // UTF-8 BOM helps spreadsheet programs recognise names and labels correctly.
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

function makeSafeFilename(name) {
  const safe = name
    .normalize('NFC')
    .replace(/[\\/:*?"<>|\u0000-\u001F]/g, '_')
    .replace(/[. ]+$/g, '')
    .slice(0, 120);
  return `${safe || 'participant'}.csv`;
}

function downloadCsv() {
  const csv = makeCsv(visitLog);
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
  if (csvObjectUrl) URL.revokeObjectURL(csvObjectUrl);
  csvObjectUrl = URL.createObjectURL(blob);
  const filename = makeSafeFilename(participantName);

  elements.downloadAgain.href = csvObjectUrl;
  elements.downloadAgain.download = filename;
  elements.downloadAgain.hidden = false;

  // This is invoked directly as part of the participant's final route-button tap,
  // which gives mobile browsers the best chance of allowing the automatic download.
  const downloadAnchor = document.createElement('a');
  downloadAnchor.href = csvObjectUrl;
  downloadAnchor.download = filename;
  downloadAnchor.style.display = 'none';
  document.body.appendChild(downloadAnchor);
  downloadAnchor.click();
  downloadAnchor.remove();
}

function finishExperiment() {
  experimentFinished = true;
  elements.choices.replaceChildren();
  elements.choices.hidden = true;
  elements.choiceHeading.hidden = true;
  elements.finishedMessage.hidden = false;
  elements.experimentMeta.textContent = `Participant: ${participantName} · ${visitLog.length} segment visit(s) logged`;
  downloadCsv();
}

elements.participantName.addEventListener('input', () => {
  elements.startButton.hidden = elements.participantName.value.trim().length === 0;
});

elements.participantForm.addEventListener('submit', (event) => {
  event.preventDefault();
  startExperiment();
});

window.addEventListener('beforeunload', () => {
  if (csvObjectUrl) URL.revokeObjectURL(csvObjectUrl);
});

loadAndValidateMap();