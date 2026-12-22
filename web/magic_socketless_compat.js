import { app } from "../../scripts/app.js";

/**
 * ComfyUI Frontend 1.61.x compatibility helper for Magic Assistant nodes.
 *
 * In ComfyUI Frontend 1.61.13, `useStringWidget` and `addComboWidget` do not
 * forward `inputSpec.socketless` onto `widget.options.socketless`, so
 * `addInputWidget` still creates hidden LiteGraph input slots in `node.inputs`
 * for `required` widgets ahead of `optional` sockets (such as
 * `original_prompt_in` / `prepend_text` / `image_input`).
 *
 * When a node is Bypassed (`mode === 4`), LiteGraph's `_getBypassSlotIndex`
 * picks the first type-matching slot in `node.inputs` without checking whether
 * it is connected, causing Bypass pass-through to drop the wired optional
 * socket. Stripping unlinked `socketless: true` widget slots from `node.inputs`
 * (while keeping `node.widgets` and any already-linked legacy slots intact)
 * makes Bypass work reliably on both LiteGraph and Nodes 2.0.
 */

function collectSocketlessInputNames(nodeData) {
    const names = new Set();
    const groups = [nodeData?.input?.required, nodeData?.input?.optional];
    for (const group of groups) {
        if (!group || typeof group !== "object") continue;
        for (const [name, spec] of Object.entries(group)) {
            if (Array.isArray(spec) && spec[1] && spec[1].socketless === true) {
                names.add(name);
            }
        }
    }
    return names;
}

function isSlotConnected(node, index) {
    const slot = node.inputs?.[index];
    if (!slot) return false;
    if (node.graph && typeof node.isInputConnected === "function") {
        if (node.isInputConnected(index)) return true;
    }
    // Before LGraph.configure materializes links, serialized link IDs may still
    // sit on the slot descriptor.
    try {
        if (node.graph && typeof node.getInputLink === "function") {
            return node.getInputLink(index) != null;
        }
        return slot.link != null;
    } catch {
        return false;
    }
}

function stripUnlinkedSocketlessInputs(node, socketlessNames) {
    if (!node || !socketlessNames || socketlessNames.size === 0) return;

    if (Array.isArray(node.widgets)) {
        for (const w of node.widgets) {
            if (w && socketlessNames.has(w.name)) {
                w.options = w.options || {};
                w.options.socketless = true;
            }
        }
    }

    if (!Array.isArray(node.inputs) || node.inputs.length === 0) return;
    for (let i = node.inputs.length - 1; i >= 0; i--) {
        const slot = node.inputs[i];
        if (!slot || !socketlessNames.has(slot.name)) continue;
        if (isSlotConnected(node, i)) continue;
        if (typeof node.removeInput === "function") {
            node.removeInput(i);
        } else {
            node.inputs.splice(i, 1);
        }
    }
}

app.registerExtension({
    name: "Magic.Assistant.SocketlessCompat",
    async beforeRegisterNodeDef(nodeType, nodeData) {
        if (!nodeData?.name?.startsWith("Magic")) return;

        const socketlessNames = collectSocketlessInputNames(nodeData);
        if (socketlessNames.size === 0) return;

        const origOnNodeCreated = nodeType.prototype.onNodeCreated;
        nodeType.prototype.onNodeCreated = function () {
            const r = origOnNodeCreated ? origOnNodeCreated.apply(this, arguments) : undefined;
            stripUnlinkedSocketlessInputs(this, socketlessNames);
            return r;
        };

        const origOnConfigure = nodeType.prototype.onConfigure;
        nodeType.prototype.onConfigure = function () {
            const r = origOnConfigure ? origOnConfigure.apply(this, arguments) : undefined;
            // Defer until LGraph.configure finishes materializing & realigning links
            // so we only remove genuinely unlinked legacy widget slots.
            setTimeout(() => {
                stripUnlinkedSocketlessInputs(this, socketlessNames);
            }, 0);
            return r;
        };
    },
});
