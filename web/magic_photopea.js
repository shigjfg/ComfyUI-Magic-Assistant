import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";
import "./magic_ui_shared.js";
import { ensureLocalStudioCss, showLocalStudioModal } from "./magic_local_studio.js";

const NODE_NAME = "MagicPhotopeaNode";
const WIN_ID = "magic-photopea-window";
const GALLERY_ID = "magic-image-gallery";

// --- 0. 全局设置记忆 ---
const SETTINGS_KEY = "MagicPhotopea_GallerySettings";
const PINNED_KEY = "MagicPhotopea_PinnedFiles"; // 🌟 新增：固定文件记忆

const getSettings = () => {
    try {
        const s = JSON.parse(localStorage.getItem(SETTINGS_KEY));
        return (s && s.size) ? s : { size: 140, sort: "default" };
    } catch { return { size: 140, sort: "default" }; }
};
const saveSettings = (settings) => {
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
};

// 🌟 新增：获取和保存固定列表
const getPinnedFiles = () => {
    try {
        return new Set(JSON.parse(localStorage.getItem(PINNED_KEY)));
    } catch { return new Set(); }
};
const savePinnedFiles = (set) => {
    localStorage.setItem(PINNED_KEY, JSON.stringify([...set]));
};

// --- 0.5 多语言辅助（读取 language_switcher.js）---
function getCurrentLang() {
    try {
        if (typeof window !== "undefined" && typeof window.getCurrentLanguage === "function") {
            return window.getCurrentLanguage() || "zh";
        }
        return localStorage.getItem("magic_assistant_language") || "zh";
    } catch {
        return "zh";
    }
}

function mpT(key) {
    if (!key) return key;
    try {
        const lang = getCurrentLang();
        if (typeof window !== "undefined" && typeof window.translateText === "function") {
            return window.translateText(key, lang, NODE_NAME);
        }
        return key;
    } catch {
        return key;
    }
}

// --- 1. 监听 Python 消息 ---
api.addEventListener("magic_photopea_imported", ({ detail }) => {
    const { node_id, filename } = detail;
    const node = app.graph.getNodeById(node_id);
    if (node) refreshNodeImageWidget(node, filename);
});

// 监听语言切换事件，实时重绘所有 MagicPhotopeaNode 的原生双按钮
if (typeof window !== "undefined") {
    window.addEventListener("magic-language-change", () => {
        try {
            const nodes = app.graph?.nodes ?? app.graph?._nodes ?? [];
            for (const n of nodes) {
                if (n?.type === NODE_NAME || n?.comfyClass === NODE_NAME) {
                    n.setDirtyCanvas?.(true, true);
                }
            }
            app.canvas?.setDirty?.(true, true);
        } catch (_) {}
    });
}

app.registerExtension({
    name: "Magic.Photopea.Studio",
    async beforeRegisterNodeDef(nodeType, nodeData, app) {
        if (nodeData.name === NODE_NAME) {
            const onNodeCreated = nodeType.prototype.onNodeCreated;
            nodeType.prototype.onNodeCreated = function () {
                const r = onNodeCreated ? onNodeCreated.apply(this, arguments) : undefined;
                
                this.addWidget("button", "🖼️ 打开图库 / Open Gallery", null, () => {
                    showGalleryModal(this);
                });

                ensureLocalStudioCss();
                this.addCustomWidget(createDualEditorButtonWidget(this));
                
                return r;
            };
        }
    }
});

// ============================================================
// 🧩 Native LiteGraph Dual-Button Widget (matches ComfyUI buttons 1:1)
// ============================================================
function createDualEditorButtonWidget(node) {
    let hoveredSide = null; // "left" | "right" | null
    let pressedSide = null;

    const getRects = (widgetWidth, y, H) => {
        const margin = 15;
        const gap = 6;
        const totalW = Math.max(40, widgetWidth - margin * 2);
        const btnW = (totalW - gap) / 2;
        return {
            left: { x: margin, y, w: btnW, h: H },
            right: { x: margin + btnW + gap, y, w: btnW, h: H },
        };
    };

    const hitSide = (pos, widgetWidth, y, H) => {
        if (!pos) return null;
        const [px, py] = pos;
        if (py < y || py > y + H) return null;
        const { left, right } = getRects(widgetWidth, y, H);
        if (px >= left.x && px <= left.x + left.w) return "left";
        if (px >= right.x && px <= right.x + right.w) return "right";
        return null;
    };

    return {
        name: "magic_photopea_dual_editor",
        type: "magic_dual_button",
        value: null,
        options: { serialize: false },
        y: 0,
        last_y: 0,
        computeSize(width) {
            return [width, 20];
        },
        draw(ctx, targetNode, widgetWidth, y, H) {
            this.last_y = y;
            const height = H || 20;
            const { left, right } = getRects(widgetWidth, y, height);
            const showText = !ctx.low_quality;

            const drawNativeButton = (rect, label, isHover, isPressed) => {
                ctx.save();
                ctx.fillStyle = isPressed ? "#1b1b1e" : isHover ? "#2d2d33" : "#222222";
                ctx.strokeStyle = isHover ? "#7a7a85" : "#555555";
                ctx.lineWidth = 1;
                ctx.beginPath();
                ctx.rect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
                ctx.fill();
                ctx.stroke();

                if (showText) {
                    ctx.fillStyle = isHover ? "#ffffff" : "#dddddd";
                    ctx.font = "12px Arial, -apple-system, BlinkMacSystemFont, 'Microsoft YaHei', sans-serif";
                    ctx.textAlign = "center";
                    ctx.textBaseline = "middle";
                    ctx.save();
                    ctx.beginPath();
                    ctx.rect(rect.x + 4, rect.y, rect.w - 8, rect.h);
                    ctx.clip();
                    ctx.fillText(label, rect.x + rect.w / 2, rect.y + rect.h / 2 + 0.5);
                    ctx.restore();
                }
                ctx.restore();
            };

            drawNativeButton(left, mpT("🖌️ Photopea编辑"), hoveredSide === "left", pressedSide === "left");
            drawNativeButton(right, mpT("🛠️ 本地处理"), hoveredSide === "right", pressedSide === "right");
        },
        mouse(event, pos, targetNode) {
            const H = 20;
            const y = this.last_y ?? this.y ?? 0;
            const w = targetNode?.size?.[0] || 240;
            const side = hitSide(pos, w, y, H);

            if (event.type === "pointermove" || event.type === "mousemove") {
                if (hoveredSide !== side) {
                    hoveredSide = side;
                    targetNode?.setDirtyCanvas?.(true, false);
                }
                return false;
            }
            if (event.type === "pointerdown" || event.type === "mousedown") {
                if (!side) return false;
                pressedSide = side;
                targetNode?.setDirtyCanvas?.(true, false);
                return true;
            }
            if (event.type === "pointerup" || event.type === "mouseup") {
                const triggered = pressedSide && pressedSide === side ? side : null;
                pressedSide = null;
                targetNode?.setDirtyCanvas?.(true, false);
                if (triggered === "left") {
                    showPhotopeaModal(targetNode || node);
                    return true;
                }
                if (triggered === "right") {
                    showLocalStudioModal(targetNode || node, (newFilename) => {
                        refreshNodeImageWidget(targetNode || node, newFilename);
                    });
                    return true;
                }
                return false;
            }
            return false;
        },
    };
}

// ============================================================
// 🖼️ Part 1: Magic Gallery V4.3 (Pin Feature Added)
// ============================================================
function showGalleryModal(node) {
    if (document.getElementById(GALLERY_ID)) return;

    const widget = node.widgets.find(w => w.name === "image");
    if (!widget) {
        alert("没有找到图片列表！(Component 'image' missing)");
        return;
    }

    // 状态管理
    let fileList = [];
    let currentSettings = getSettings();
    let isEditMode = false;
    let selectedFiles = new Set();
    let pinnedFiles = getPinnedFiles(); // 🌟 加载固定列表
    // 过滤掉 clipspace 文件（历史遗留数据兼容）
    pinnedFiles = new Set([...pinnedFiles].filter(f => !f.toLowerCase().startsWith("clipspace-") && !f.startsWith("clipspace/")));
    savePinnedFiles(pinnedFiles);

    // --- DOM 结构 ---
    const modal = document.createElement("div");
    modal.id = GALLERY_ID;
    modal.className = "ma-modal-backdrop";
    modal.style.zIndex = "9999";

    const container = document.createElement("div");
    container.className = "ma-modal ma-modal-static-anim";
    container.style.cssText = `width: 90%; height: 90%;`;

    const header = document.createElement("div");
    header.style.cssText = "padding: 13px 20px; background: #09090b; border-bottom: 1px solid rgba(255,255,255,0.07); display: flex; gap: 12px; align-items: center; user-select: none; min-height: 58px; flex-wrap: wrap;";

    const grid = document.createElement("div");
    grid.style.cssText = `flex: 1; overflow-y: auto; padding: 20px; background: #111114; display: grid; grid-template-columns: repeat(auto-fill, minmax(var(--card-size, 140px), 1fr)); gap: 14px; align-content: start;`;
    grid.style.setProperty('--card-size', currentSettings.size + "px");

    // --- API Interactions ---
    const fetchFileList = async () => {
        try {
            const resp = await api.fetchApi("/ma/get_file_list");
            const data = await resp.json();
            if (data.files) {
                fileList = data.files;
                widget.options.values = fileList; 
            }
            renderAll();
        } catch (e) {
            console.error("Fetch list failed:", e);
            fileList = [...widget.options.values].filter(f => f !== "canvas_empty.png");
            renderAll();
        }
    };

    const deleteFileAPI = async (filename) => {
        const subfolder = ""; 
        try {
            const resp = await api.fetchApi("/ma/delete_file", {
                method: "POST",
                body: JSON.stringify({ filename, subfolder })
            });
            const data = await resp.json();
            return data.status === "success";
        } catch (e) { return false; }
    };

    const renameFileAPI = async (oldName, newName) => {
        if (!newName || newName === oldName) return false;
        if (newName.includes("/") || newName.includes("\\")) return false;
        const oldExt = oldName.split('.').pop();
        if (!newName.endsWith('.' + oldExt)) newName += '.' + oldExt;
        const subfolder = "";
        try {
            const resp = await api.fetchApi("/ma/rename_file", {
                method: "POST",
                body: JSON.stringify({ old_name: oldName, new_name: newName, subfolder })
            });
            const data = await resp.json();
            if (data.status === "success") {
                const idx = widget.options.values.indexOf(oldName);
                if (idx !== -1) widget.options.values[idx] = newName;
                if (widget.value === oldName) {
                    setNodeImageWidgetValue(node, newName);
                }
                
                // 🌟 如果文件被重命名，也要更新 pinnedFiles
                if (pinnedFiles.has(oldName)) {
                    pinnedFiles.delete(oldName);
                    pinnedFiles.add(newName);
                    savePinnedFiles(pinnedFiles);
                }
                return true;
            }
            return false;
        } catch (e) { return false; }
    };

    const clearClipspaceAPI = async () => {
        try {
            const resp = await api.fetchApi("/ma/clear_clipspace", { method: "POST" });
            const data = await resp.json();
            return data;
        } catch (e) {
            return { status: "error", message: e };
        }
    };

    // --- Header Rendering ---
    const renderHeader = () => {
        header.innerHTML = "";
        
        if (isEditMode) {
            header.style.background = "rgba(239, 68, 68, 0.08)"; 
            
            const selectAllBtn = document.createElement("button");
            // 🌟 逻辑调整：全选时只计算“未固定”的文件
            const selectableFiles = fileList.filter(f => !pinnedFiles.has(f));
            const isAllSelected = selectedFiles.size > 0 && selectedFiles.size === selectableFiles.length;
            
            selectAllBtn.innerHTML = isAllSelected ? "❌ 取消全选" : "✅ 全选 (排除固定)";
            selectAllBtn.className = "mp-btn-primary";
            selectAllBtn.onclick = () => {
                if (isAllSelected) {
                    selectedFiles.clear();
                } else {
                    fileList.forEach(f => {
                        // 🌟 重点：只有未固定的才会被选中
                        if (!pinnedFiles.has(f)) selectedFiles.add(f);
                    });
                }
                renderAll();
            };

            const title = document.createElement("div");
            title.innerHTML = `<span style="font-size:13px; margin-left:8px; color:#a1a1aa;">待删: <b style="color:#f87171">${selectedFiles.size}</b> 张</span>`;
            
            const delSelBtn = document.createElement("button");
            delSelBtn.innerHTML = `🗑️ 删除选中 (${selectedFiles.size})`;
            delSelBtn.className = "mp-btn-danger";
            delSelBtn.style.marginLeft = "auto";
            delSelBtn.onclick = async () => {
                if (selectedFiles.size === 0) return;
                if (!confirm(`⚠️ 高能预警\n\n确定要永久删除这 ${selectedFiles.size} 张图片吗？\n(固定的图片很安全，不会被删除)`)) return;
                
                delSelBtn.textContent = "正在删除...";
                const toDelete = [...selectedFiles];
                for (const file of toDelete) {
                    await deleteFileAPI(file);
                }
                selectedFiles.clear();
                await fetchFileList();
            };

            const doneBtn = document.createElement("button");
            doneBtn.innerHTML = "退出编辑";
            doneBtn.className = "mp-btn-success";
            doneBtn.onclick = () => { isEditMode = false; selectedFiles.clear(); renderAll(); };

            header.appendChild(selectAllBtn);
            header.appendChild(title);
            header.appendChild(delSelBtn);
            header.appendChild(doneBtn);
        } else {
            header.style.background = "#09090b";

            const searchInput = document.createElement("input");
            searchInput.type = "text"; searchInput.placeholder = "🔍 搜索...";
            searchInput.className = "mp-input";
            searchInput.style.maxWidth = "220px";
            searchInput.oninput = (e) => renderGrid(e.target.value);

            const sortSelect = document.createElement("select");
            sortSelect.className = "mp-select";
            sortSelect.innerHTML = `<option value="default">📅 默认</option><option value="oldest">📅 旧图在前</option><option value="name_asc">🔤 A-Z</option>`;
            sortSelect.value = currentSettings.sort;
            sortSelect.onchange = (e) => { currentSettings.sort = e.target.value; saveSettings(currentSettings); renderGrid(searchInput.value); };

            const sliderContainer = document.createElement("div");
            sliderContainer.style.display = "flex";
            sliderContainer.style.alignItems = "center";
            sliderContainer.innerHTML = "<span style='font-size:12px;margin-right:8px;color:#a1a1aa;'>缩放</span>";
            const sizeSlider = document.createElement("input");
            sizeSlider.type = "range"; sizeSlider.min = "80"; sizeSlider.max = "400"; sizeSlider.step = "10";
            sizeSlider.style.accentColor = "#6366f1";
            sizeSlider.value = currentSettings.size;
            sizeSlider.oninput = (e) => grid.style.setProperty('--card-size', e.target.value + "px");
            sizeSlider.onchange = (e) => { currentSettings.size = e.target.value; saveSettings(currentSettings); };
            sliderContainer.appendChild(sizeSlider);

            const editBtn = document.createElement("button");
            editBtn.innerHTML = "✏️ 批量管理";
            editBtn.className = "mp-btn-primary";
            editBtn.onclick = () => { isEditMode = true; renderAll(); };

            const clearCacheBtn = document.createElement("button");
            clearCacheBtn.innerHTML = "🧹 清空缓存";
            clearCacheBtn.className = "mp-btn-warning";
            clearCacheBtn.onclick = async () => {
                if (!confirm("确定要清空 clipspace 和 pasted 缓存吗？")) return;
                clearCacheBtn.textContent = "⏳...";
                const res = await clearClipspaceAPI();
                if (res.status === "success") {
                    const rootCount = res.root_cache_count || 0;
                alert(`✅ 清理完成！\n\n🗂️ clipspace: ${res.clipspace_count} 张\n📋 pasted: ${res.pasted_count} 张\n📂 根目录缓存 ${rootCount} 张\n📦 共计: ${res.total_count} 张`);
                    fetchFileList();
                }
                clearCacheBtn.innerHTML = "🧹 清空缓存";
            };

            const closeBtn = document.createElement("button");
            closeBtn.innerHTML = "✕";
            closeBtn.className = "mp-btn-close";
            closeBtn.onclick = () => modal.remove();

            header.appendChild(searchInput);
            header.appendChild(sortSelect);
            header.appendChild(sliderContainer);
            header.appendChild(editBtn);
            header.appendChild(clearCacheBtn);
            header.appendChild(closeBtn);
        }
    };

    // --- Grid Rendering ---
    const renderGrid = (filterText = "") => {
        grid.innerHTML = "";
        const lowerFilter = filterText.toLowerCase();
        let displayFiles = fileList.filter(f => f.toLowerCase().includes(lowerFilter));
        
        if (currentSettings.sort === "name_asc") displayFiles.sort((a, b) => a.localeCompare(b));
        else if (currentSettings.sort === "oldest") displayFiles = [...displayFiles].reverse();

        displayFiles.forEach(filename => {
            const card = document.createElement("div");
            card.className = "mp-card"; 
            
            const isSelected = selectedFiles.has(filename);
            const isPinned = pinnedFiles.has(filename); // 🌟 获取固定状态

            if (isPinned) card.classList.add("pinned");
            if (isSelected) card.classList.add("selected");

            card.onclick = (e) => {
                if (["INPUT", "BUTTON"].includes(e.target.tagName)) return;
                if (isEditMode) {
                    // 🌟 重点：如果被固定，无法被选中，也无法被取消固定（需要点按钮）
                    if (isPinned) return; 

                    if (selectedFiles.has(filename)) selectedFiles.delete(filename);
                    else selectedFiles.add(filename);
                    renderHeader(); 
                    if (selectedFiles.has(filename)) card.classList.add("selected");
                    else card.classList.remove("selected");
                } else {
                    setNodeImageWidgetValue(node, filename);
                    modal.remove();
                }
            };

            const imgContainer = document.createElement("div");
            imgContainer.className = "mp-img-box";
            const img = document.createElement("img");
            img.loading = "lazy";
            
            const safeName = encodeURIComponent(filename);
            if (filename.toLowerCase().startsWith("clipspace-") || filename.startsWith("clipspace/")) {
                 img.src = api.apiURL(`/view?filename=${safeName}&type=input`);
            } else {
                img.onload = () => { img.style.opacity = "1"; };
                img.src = api.apiURL(`/view?filename=${safeName}&type=input`);
            }
            imgContainer.appendChild(img);
            card.appendChild(imgContainer);

            // 🌟 编辑模式下的按钮逻辑
            if (isEditMode && !filename.toLowerCase().startsWith("clipspace-") && !filename.startsWith("clipspace/")) {
                // 1. 固定按钮 (Pin Button)
                const pinBtn = document.createElement("button");
                pinBtn.className = isPinned ? "mp-card-pin active" : "mp-card-pin";
                pinBtn.innerHTML = "📌";
                pinBtn.title = isPinned ? "取消固定" : "固定此图";
                pinBtn.onclick = (e) => {
                    e.stopPropagation();
                    if (pinnedFiles.has(filename)) {
                        pinnedFiles.delete(filename);
                    } else {
                        pinnedFiles.add(filename);
                        selectedFiles.delete(filename);
                    }
                    savePinnedFiles(pinnedFiles);
                    renderAll();
                };
                card.appendChild(pinBtn);

                // 2. 删除按钮 (Delete Button)
                if (!isPinned) {
                    const delBtn = document.createElement("button");
                    delBtn.className = "mp-card-del";
                    delBtn.innerHTML = "×";
                    delBtn.onclick = async (e) => {
                        e.stopPropagation();
                        if (!confirm(`确定删除 ${filename} 吗？`)) return;
                        if (await deleteFileAPI(filename)) {
                            fileList = fileList.filter(f => f !== filename);
                            selectedFiles.delete(filename);
                            renderAll();
                        }
                    };
                    card.appendChild(delBtn);
                }
            }

            const label = document.createElement("div");
            label.className = "mp-label";
            label.textContent = filename;
            label.title = filename;

            if (isEditMode && !filename.toLowerCase().startsWith("clipspace-") && !filename.startsWith("clipspace/") && !isPinned) {
                label.style.cursor = "text";
                label.style.textDecoration = "underline";
                label.onclick = (e) => {
                    e.stopPropagation(); 
                    const input = document.createElement("input");
                    input.type = "text"; 
                    input.value = filename; 
                    input.className = "mp-rename-input";
                    
                    const doRename = async () => {
                        const newName = input.value.trim();
                        if (newName && newName !== filename) {
                            input.disabled = true;
                            input.style.opacity = 0.5;
                            const success = await renameFileAPI(filename, newName);
                            if (success) {
                                const idx = fileList.indexOf(filename);
                                if (idx !== -1) fileList[idx] = newName;
                                renderAll();
                                return;
                            } else {
                                alert("重命名失败或文件名已存在");
                            }
                        }
                        label.textContent = filename;
                    };

                    input.onblur = doRename;
                    input.onkeydown = (ev) => { if(ev.key === 'Enter') input.blur(); };
                    input.onclick = (ev) => ev.stopPropagation(); 
                    label.textContent = ""; 
                    label.appendChild(input); 
                    input.focus();
                };
            }
            card.appendChild(label);
            grid.appendChild(card);
        });
    };

    const renderAll = () => {
        renderHeader();
        const input = header.querySelector("input[type=text]");
        renderGrid(input ? input.value : "");
    };

    if (!document.getElementById("mp-styles")) {
        const style = document.createElement("style");
        style.id = "mp-styles";
        style.innerHTML = `
            .mp-card { position: relative; background: #18181c; border-radius: 10px; overflow: hidden; border: 1px solid rgba(255,255,255,0.08); cursor: pointer; transition: all 0.16s ease; }
            .mp-card:hover { border-color: rgba(255,255,255,0.22); transform: translateY(-2px); box-shadow: 0 8px 20px rgba(0,0,0,0.45); }
            .mp-card.selected { border-color: #ef4444; background: rgba(239, 68, 68, 0.14); transform: scale(0.98); box-shadow: 0 0 0 1px #ef4444; }
            /* 🌟 固定状态样式 */
            .mp-card.pinned { border-color: #10b981; box-shadow: 0 0 0 1px rgba(16, 185, 129, 0.35); opacity: 1; }
            
            .mp-img-box { width: 100%; aspect-ratio: 1/1; background: #09090b; display: flex; align-items: center; justify-content: center; overflow: hidden; }
            .mp-img-box img { width: 100%; height: 100%; object-fit: contain; opacity: 0; transition: opacity 0.3s; }
            .mp-label { padding: 8px 10px; font-size: 11.5px; color: #d4d4d8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-align: center; background: #141418; border-top: 1px solid rgba(255,255,255,0.06); height: 32px; line-height: 15px; }
            
            .mp-btn-primary { padding: 7px 14px; background: #6366f1; color: white; border: 1px solid rgba(255,255,255,0.14); border-radius: 6px; cursor: pointer; font-size: 12.5px; font-weight: 600; transition: all 0.14s ease; }
            .mp-btn-primary:hover { background: #818cf8; }
            .mp-btn-danger { padding: 7px 14px; background: rgba(239, 68, 68, 0.16); color: #f87171; border: 1px solid rgba(239, 68, 68, 0.4); border-radius: 6px; cursor: pointer; font-size: 12.5px; font-weight: 500; transition: all 0.14s ease; }
            .mp-btn-danger:hover { background: rgba(239, 68, 68, 0.26); border-color: #ef4444; color: #fca5a5; }
            .mp-btn-success { padding: 7px 14px; background: rgba(16, 185, 129, 0.16); color: #34d399; border: 1px solid rgba(16, 185, 129, 0.4); border-radius: 6px; cursor: pointer; font-size: 12.5px; font-weight: 600; transition: all 0.14s ease; }
            .mp-btn-success:hover { background: rgba(16, 185, 129, 0.26); border-color: #10b981; }
            .mp-btn-warning { padding: 7px 14px; background: rgba(245, 158, 11, 0.16); color: #fbbf24; border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 6px; cursor: pointer; font-size: 12.5px; font-weight: 600; transition: all 0.14s ease; }
            .mp-btn-warning:hover { background: rgba(245, 158, 11, 0.26); border-color: #f59e0b; }
            .mp-btn-close { margin-left: auto; width: 30px; height: 30px; background: transparent; color: #a1a1aa; border: 1px solid transparent; border-radius: 6px; cursor: pointer; font-size: 16px; transition: all 0.14s ease; display: inline-flex; align-items: center; justify-content: center; }
            .mp-btn-close:hover { background: #222228; border-color: rgba(255,255,255,0.12); color: #f4f4f5; }
            .mp-input { padding: 7px 11px; background: #141418; color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12); border-radius: 6px; outline: none; font-size: 12.5px; transition: border-color 0.14s ease; }
            .mp-input:focus { border-color: #6366f1; box-shadow: 0 0 0 2px rgba(99,102,241,0.22); }
            .mp-select { padding: 7px 11px; background: #141418; color: #f4f4f5; border: 1px solid rgba(255,255,255,0.12); border-radius: 6px; outline: none; font-size: 12.5px; }
            .mp-rename-input { width: 100%; background: #09090b; color: #fbbf24; border: 1px solid #f59e0b; text-align: center; border-radius: 4px; outline: none; }
            
            /* 🌟 删除按钮 (左上角) */
            .mp-card-del { 
                position: absolute; top: 6px; left: 6px; width: 24px; height: 24px; 
                background: rgba(239, 68, 68, 0.9); color: white; border: 1px solid rgba(255,255,255,0.25); border-radius: 6px; 
                cursor: pointer; z-index: 10; display: flex; align-items: center; justify-content: center; 
                font-weight: bold; box-shadow: 0 2px 6px rgba(0,0,0,0.5); transition: transform 0.14s;
            }
            .mp-card-del:hover { transform: scale(1.08); background: #ef4444; }

            /* 🌟 固定按钮 (删除按钮下方) */
            .mp-card-pin {
                position: absolute; top: 36px; left: 6px; width: 24px; height: 24px;
                background: rgba(9, 9, 11, 0.78); color: #a1a1aa; border: 1px solid rgba(255,255,255,0.18); border-radius: 6px;
                cursor: pointer; z-index: 10; display: flex; align-items: center; justify-content: center;
                font-size: 13px; transition: all 0.16s; backdrop-filter: blur(4px);
            }
            .mp-card-pin:hover { background: #27272e; color: #f4f4f5; border-color: rgba(255,255,255,0.3); }
            .mp-card-pin.active { background: #10b981; color: white; border-color: rgba(255,255,255,0.4); box-shadow: 0 0 8px rgba(16, 185, 129, 0.5); }
        `;
        document.head.appendChild(style);
    }
    container.appendChild(header);
    container.appendChild(grid);
    modal.appendChild(container);
    document.body.appendChild(modal);
    fetchFileList();
}

// ============================================================
// 🎨 Part 2: Photopea Editor
// ============================================================
function showPhotopeaModal(node) {
    let win = document.getElementById(WIN_ID);
    if (win) {
        win._maCleanup?.();
        win.remove();
    }

    const getViewportBounds = () => {
        const vw = Math.max(320, Math.floor(window.innerWidth));
        const vh = Math.max(320, Math.floor(window.innerHeight));
        const minW = Math.min(800, Math.max(320, vw - 16));
        const minH = Math.min(600, Math.max(320, vh - 16));
        return { vw, vh, minW, minH };
    };

    const { vw, vh, minW, minH } = getViewportBounds();
    const initWidth = Math.max(minW, Math.min(Math.floor(vw * 0.9), vw - 16));
    const initHeight = Math.max(minH, Math.min(Math.floor(vh * 0.85), vh - 16));
    const initLeft = Math.max(0, Math.floor((vw - initWidth) / 2));
    const initTop = Math.max(0, Math.floor((vh - initHeight) / 2));

    win = document.createElement("div");
    win.id = WIN_ID;
    win.className = "ma-modal ma-modal-static-anim";
    win.dataset.currentNodeId = node.id;
    win.style.cssText = `position: fixed; top: ${initTop}px; left: ${initLeft}px; width: ${initWidth}px; height: ${initHeight}px; min-width: ${minW}px; min-height: ${minH}px; max-width: 100vw; max-height: 100vh; z-index: 9000; resize: both;`;

    // Header
    const header = document.createElement("div");
    header.className = "ma-modal-header";
    header.style.padding = "10px 16px";
    header.innerHTML = `<div class="ma-modal-title"><b>🎨 Magic Photopea Studio</b> <span style="font-size:11px;color:#71717a;font-weight:400;">(v4.4 PasteClean)</span></div>`;
    
    const btnGroup = document.createElement("div"); btnGroup.style.display = "flex"; btnGroup.style.gap = "6px";
    
    let prevRect = null;
    const clampWindowToViewport = () => {
        if (win.dataset.isMaximized === "true") return;
        const { vw: curVw, vh: curVh, minW: curMinW, minH: curMinH } = getViewportBounds();
        win.style.minWidth = `${curMinW}px`;
        win.style.minHeight = `${curMinH}px`;
        const rect = win.getBoundingClientRect();
        const width = Math.max(curMinW, Math.min(Math.round(rect.width), curVw));
        const height = Math.max(curMinH, Math.min(Math.round(rect.height), curVh));
        const left = Math.round(Math.min(Math.max(0, curVw - width), Math.max(0, rect.left)));
        const top = Math.round(Math.min(Math.max(0, curVh - height), Math.max(0, rect.top)));
        win.style.width = `${width}px`;
        win.style.height = `${height}px`;
        win.style.left = `${left}px`;
        win.style.top = `${top}px`;
    };

    const maxBtn = document.createElement("button"); maxBtn.textContent = "⬜"; maxBtn.className = "ma-modal-close";
    maxBtn.onclick = () => {
        if (win.dataset.isMaximized !== "true") {
            const rect = win.getBoundingClientRect();
            prevRect = {
                left: Math.round(rect.left),
                top: Math.round(rect.top),
                width: Math.round(rect.width),
                height: Math.round(rect.height),
            };
            win.dataset.isMaximized = "true";
            win.style.top = "0px";
            win.style.left = "0px";
            win.style.width = "100vw";
            win.style.height = "100vh";
            win.style.resize = "none";
            win.style.borderRadius = "0";
            win.style.border = "none";
            maxBtn.textContent = "❐";
        } else {
            win.dataset.isMaximized = "false";
            win.style.resize = "both";
            win.style.borderRadius = "";
            win.style.border = "";
            if (prevRect) {
                win.style.left = `${prevRect.left}px`;
                win.style.top = `${prevRect.top}px`;
                win.style.width = `${prevRect.width}px`;
                win.style.height = `${prevRect.height}px`;
            }
            clampWindowToViewport();
            maxBtn.textContent = "⬜";
        }
    };
    btnGroup.appendChild(maxBtn);

    const closeModal = () => {
        win._maCleanup?.();
        win.remove();
    };

    const closeBtn = document.createElement("button"); closeBtn.textContent = "✕"; closeBtn.className = "ma-modal-close";
    closeBtn.onclick = closeModal;
    btnGroup.appendChild(closeBtn);
    header.appendChild(btnGroup);
    win.appendChild(header);

    // Iframe Container + Iframe
    const iframeWrap = document.createElement("div");
    iframeWrap.style.cssText = "position: relative; flex: 1 1 0%; min-width: 0; min-height: 0; width: 100%; overflow: hidden; background: #09090b;";

    const iframe = document.createElement("iframe");
    const ppConfig = { "files": [], "environment": { "theme": 2, "lang": "zh", "vmode": 0, "intro": false, "menus": [1,1,1,1,1,1,1,1,1] } };
    const hash = encodeURIComponent(JSON.stringify(ppConfig));
    iframe.src = `https://www.photopea.com#${hash}`;
    iframe.setAttribute("scrolling", "no");
    iframe.style.cssText = "position: absolute; inset: 0; width: 100%; height: 100%; border: none; background: #09090b; display: block;";
    iframeWrap.appendChild(iframe);
    
    // Auto-Load
    iframe.onload = async () => {
        let filename = "";
        const widget = node.widgets.find(w => w.name === "image");
        if (widget) filename = widget.value;

        if ((!filename || filename === "canvas_empty.png") && node.imgs && node.imgs.length > 0) {
             const src = node.imgs[0].src;
             const match = src.match(/filename=([^&]+)/);
             if (match) filename = decodeURIComponent(match[1]);
        }

        if (filename && filename !== "canvas_empty.png") {
            try {
                let blob = null;
                const safeName = encodeURIComponent(filename);
                const resp = await api.fetchApi(`/view?filename=${safeName}&type=input`);
                if (resp.status === 200) blob = await resp.blob();

                if (blob) {
                    const buffer = await blob.arrayBuffer();
                    if (win.isConnected && iframe.contentWindow) {
                        iframe.contentWindow.postMessage(buffer, "*");
                        setTimeout(() => {
                            if (win.isConnected && iframe.contentWindow) {
                                iframe.contentWindow.postMessage(buffer, "*");
                            }
                        }, 800);
                    }
                }
            } catch (e) { console.error(e); }
        }
    };

    // Footer
    const footer = document.createElement("div");
    footer.className = "ma-modal-footer";
    footer.innerHTML = `<button id="mp-save-btn" class="ma-btn ma-btn-primary" style="padding:8px 22px;">💾 保存并发送 (Save)</button>`;
    
    win.appendChild(iframeWrap);
    win.appendChild(footer);
    document.body.appendChild(win);

    const saveBtn = footer.querySelector("#mp-save-btn");
    saveBtn.onclick = () => {
        saveBtn.disabled = true; saveBtn.textContent = "⏳ 传输中...";
        iframe.contentWindow.postMessage("activeDocument.saveToOE('png');", "*");
    };

    const handleMessage = async (e) => {
        if (e.source !== iframe.contentWindow) return;
        if (e.data instanceof ArrayBuffer) {
            try {
                const blob = new Blob([e.data], { type: "image/png" });
                const file = new File([blob], `Photopea_${Date.now()}.png`, { type: "image/png" });
                const body = new FormData();
                body.append("image", file); 
                body.append("subfolder", ""); 
                body.append("type", "input");

                const resp = await api.fetchApi("/upload/image", { method: "POST", body });
                const result = await resp.json();

                const currentNode = app.graph.getNodeById(win.dataset.currentNodeId);
                if (currentNode) refreshNodeImageWidget(currentNode, result.name);

                setTimeout(() => { closeModal(); }, 500);
            } catch (err) {
                saveBtn.disabled = false;
                saveBtn.textContent = "💾 保存并发送 (Save)";
                alert("Upload failed: " + err);
            }
        }
    };
    window.addEventListener("message", handleMessage);

    let isDragging = false;
    let startX = 0, startY = 0, startLeft = 0, startTop = 0, dragWidth = 0, dragHeight = 0;

    const handleWindowResize = () => {
        if (!isDragging) clampWindowToViewport();
    };
    window.addEventListener("resize", handleWindowResize);

    win._maCleanup = () => {
        window.removeEventListener("message", handleMessage);
        window.removeEventListener("resize", handleWindowResize);
    };

    header.addEventListener("pointerdown", (e) => {
        if (e.button !== 0 || e.target.closest("button")) return;
        if (win.dataset.isMaximized === "true") return;
        const rect = win.getBoundingClientRect();
        isDragging = true;
        startX = e.clientX;
        startY = e.clientY;
        startLeft = rect.left;
        startTop = rect.top;
        dragWidth = Math.round(rect.width);
        dragHeight = Math.round(rect.height);
        win.style.width = `${dragWidth}px`;
        win.style.height = `${dragHeight}px`;
        win.style.left = `${Math.round(startLeft)}px`;
        win.style.top = `${Math.round(startTop)}px`;
        iframe.style.pointerEvents = "none";
        e.preventDefault();
        header.setPointerCapture(e.pointerId);
    });
    header.addEventListener("pointermove", (e) => {
        if (!isDragging) return;
        const maxLeft = Math.max(0, window.innerWidth - dragWidth);
        const maxTop = Math.max(0, window.innerHeight - dragHeight);
        const left = Math.round(Math.min(maxLeft, Math.max(0, startLeft + e.clientX - startX)));
        const top = Math.round(Math.min(maxTop, Math.max(0, startTop + e.clientY - startY)));
        win.style.left = `${left}px`;
        win.style.top = `${top}px`;
    });
    const stopDragging = (e) => {
        if (!isDragging) return;
        isDragging = false;
        iframe.style.pointerEvents = "";
        if (e?.pointerId != null && header.hasPointerCapture(e.pointerId)) {
            header.releasePointerCapture(e.pointerId);
        }
    };
    header.addEventListener("pointerup", stopDragging);
    header.addEventListener("pointercancel", stopDragging);
    header.addEventListener("lostpointercapture", stopDragging);
}

// ============================================================
// 🛠️ Helpers
// ============================================================
function setNodeImageWidgetValue(node, newFileName) {
    const widget = node.widgets.find(w => w.name === "image");
    if (!widget) return;

    const oldValue = widget.value;
    widget.value = newFileName;
    widget.callback?.(newFileName);
    node.onWidgetChanged?.(widget.name, newFileName, oldValue, widget);
}

function refreshNodeImageWidget(node, newFileName) {
    const widget = node.widgets.find(w => w.name === "image");
    if (!widget) return;
    if (!widget.options.values.includes(newFileName)) {
        widget.options.values.unshift(newFileName);
    }
    setNodeImageWidgetValue(node, newFileName);
}
