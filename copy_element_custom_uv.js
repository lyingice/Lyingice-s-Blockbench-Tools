(() => {
    'use strict';
    const faceKeys = ['north', 'south', 'east', 'west', 'up', 'down'];
    const clamp = (value, low, high) => Math.max(low, Math.min(high, value));

    // Native Blockbench uses Math.getNextPower(value, 16) in TextureGenerator.generateTemplate.
    function nextPowerOfTwo(value, minimum = 16) {
        let target = Math.max(minimum, Math.ceil(Number.isFinite(value) ? value : 0));
        let power = 1;
        while (power < target) power *= 2;
        return power;
    }

    function isMesh(node) {
        return typeof Mesh !== 'undefined' && node instanceof Mesh;
    }
    function isGroup(node) {
        return typeof Group !== 'undefined' && node instanceof Group;
    }
    function isCube(node) {
        return typeof Cube !== 'undefined' && node instanceof Cube;
    }

    function selectedNodes() {
        // Blockbench keeps element selection in Outliner.selected and group selection in Group.selected.
        const nodes = [];
        const seen = new Set();
        const push = node => {
            if (!node || seen.has(node.uuid)) return;
            seen.add(node.uuid);
            nodes.push(node);
        };
        if (typeof Group !== 'undefined' && Array.isArray(Group.selected)) {
            for (const group of Group.selected) push(group);
        }
        for (const element of Outliner.selected || []) push(element);
        return nodes;
    }

    function selectionCount() {
        return selectedNodes().length;
    }

    // Only duplicate the top-most selected nodes. A selected group already brings its children.
    function topSelectedNodes(nodes) {
        const set = new Set(nodes);
        return nodes.filter(node => {
            let parent = node.parent;
            while (parent) {
                if (set.has(parent)) return false;
                parent = parent.parent;
            }
            return true;
        });
    }

    function collectCubes(nodes) {
        const cubes = [];
        const seen = new Set();
        let hasMesh = false;
        const visit = node => {
            if (isCube(node)) {
                if (!seen.has(node.uuid)) {
                    seen.add(node.uuid);
                    cubes.push(node);
                }
            } else if (isGroup(node)) {
                node.forEachChild(child => visit(child));
            } else if (isMesh(node)) {
                hasMesh = true;
            }
        };
        for (const node of nodes) visit(node);
        return { cubes, hasMesh };
    }

    function faceTexture(face) {
        try {
            return face?.getTexture?.() ?? null;
        } catch (error) {
            return null;
        }
    }

    function cubeTextures(cube) {
        const textures = new Set();
        if (!cube?.faces) return textures;
        for (const key of faceKeys) {
            const texture = faceTexture(cube.faces[key]);
            if (texture) textures.add(texture);
        }
        return textures;
    }

    function cubeSize(cube) {
        if (typeof cube.size === 'function') {
            const size = cube.size();
            if (Array.isArray(size)) return size.map(value => Math.abs(value));
        }
        if (Array.isArray(cube.from) && Array.isArray(cube.to)) {
            return [0, 1, 2].map(index => Math.abs(cube.to[index] - cube.from[index]));
        }
        return [0, 0, 0];
    }

    function faceDimensions(cube, key) {
        const [x, y, z] = cubeSize(cube);
        if (key === 'north' || key === 'south') return [x, y];
        if (key === 'east' || key === 'west') return [z, y];
        return [x, z];
    }

    // Native boxUVCubeTemplate: width = 2 * (x + z), height = y + z, integer cube dimensions.
    function boxTemplateSize(cube) {
        const [x, y, z] = cubeSize(cube).map(value => Math.round(value));
        return { width: 2 * (x + z), height: y + z, x, y, z };
    }

    function textureMetrics(texture) {
        const uvWidth = Math.max(1e-6, Number(texture.getUVWidth?.() ?? Project.texture_width ?? 16));
        const uvHeight = Math.max(1e-6, Number(texture.getUVHeight?.() ?? Project.texture_height ?? 16));
        const pixelWidth = Number(texture.width) || Number(texture.img?.naturalWidth) || 0;
        const pixelHeight = Number(texture.height) || Number(texture.img?.naturalHeight) || 0;
        return {
            uvWidth,
            uvHeight,
            pixelWidth,
            pixelHeight,
            ratioX: pixelWidth > 0 ? pixelWidth / uvWidth : 1,
            ratioY: pixelHeight > 0 ? pixelHeight / uvHeight : 1,
        };
    }

    // Native faceRect in TextureGenerator.generateTemplate:
    // size(px) = |face dimension| * pixels-per-UV-unit, rounded to a whole pixel, minimum 1px.
    function quantizedUVSize(dimension, ratio) {
        const pixels = Math.abs(dimension) * Math.max(1e-6, ratio);
        const snapped = pixels >= 0.01 && pixels < 1 ? 1 : Math.round(pixels);
        return snapped / Math.max(1e-6, ratio);
    }

    function markCells(fill, x, y, width, height, padding = false) {
        const cellsX = Math.ceil(Math.abs(width) + (padding ? 1 : 0));
        const cellsY = Math.ceil(Math.abs(height) + (padding ? 1 : 0));
        for (let dx = 0; dx < cellsX; dx++) {
            const px = x + dx;
            let row = fill[px];
            if (!row) row = fill[px] = {};
            for (let dy = 0; dy < cellsY; dy++) row[y + dy] = true;
        }
    }

    // Native fill_map seeding uses floor(min) .. ceil(max)-1 for cube faces.
    function markUVRect(fill, u0, v0, u1, v1) {
        const x = Math.floor(Math.min(u0, u1));
        const y = Math.floor(Math.min(v0, v1));
        const width = Math.ceil(Math.max(u0, u1)) - x;
        const height = Math.ceil(Math.max(v0, v1)) - y;
        if (width > 0 && height > 0) markCells(fill, x, y, width, height, false);
    }

    function isAreaFree(fill, x, y, width, height, padding) {
        const cellsX = Math.ceil(Math.abs(width) + (padding ? 1 : 0));
        const cellsY = Math.ceil(Math.abs(height) + (padding ? 1 : 0));
        for (let dx = 0; dx < cellsX; dx++) {
            const row = fill[x + dx];
            if (!row) continue;
            for (let dy = 0; dy < cellsY; dy++) {
                if (row[y + dy]) return false;
            }
        }
        return true;
    }

    // Native generateTemplate placement scan: line by line, trying (space, line) then (line, space).
    function findEmptySpot(fill, width, height, padding) {
        for (let line = 0; line < 2000; line++) {
            for (let space = 0; space <= line; space++) {
                if (isAreaFree(fill, space, line, width, height, padding)) return { x: space, y: line };
                if (space !== line && isAreaFree(fill, line, space, width, height, padding)) return { x: line, y: space };
            }
        }
        return null;
    }

    function buildOccupancy(textures) {
        const maps = new Map();
        for (const texture of textures) maps.set(texture, {});
        const getFill = texture => texture ? maps.get(texture) || null : null;

        for (const cube of Cube.all) {
            if (cube.box_uv) {
                if (!Array.isArray(cube.uv_offset)) continue;
                const size = boxTemplateSize(cube);
                if (size.width <= 0 || size.height <= 0) continue;
                for (const texture of cubeTextures(cube)) {
                    const fill = getFill(texture);
                    if (fill) markCells(fill, cube.uv_offset[0], cube.uv_offset[1], size.width, size.height, false);
                }
            } else {
                for (const key of faceKeys) {
                    const face = cube.faces?.[key];
                    if (!face?.uv || face.uv.length !== 4) continue;
                    const fill = getFill(faceTexture(face));
                    if (fill) markUVRect(fill, face.uv[0], face.uv[1], face.uv[2], face.uv[3]);
                }
            }
        }

        if (typeof Mesh !== 'undefined' && Mesh.all) {
            for (const mesh of Mesh.all) {
                for (const key in mesh.faces) {
                    const face = mesh.faces[key];
                    const fill = getFill(faceTexture(face));
                    if (!fill) continue;
                    let rect = null;
                    try {
                        rect = face.getBoundingRect?.() || null;
                    } catch (error) {
                        rect = null;
                    }
                    if (rect) {
                        markUVRect(fill, rect.ax, rect.ay, rect.bx, rect.by);
                    } else if (face.uv) {
                        let minU = Infinity, minV = Infinity, maxU = -Infinity, maxV = -Infinity;
                        for (const vertex in face.uv) {
                            const uv = face.uv[vertex];
                            if (!Array.isArray(uv)) continue;
                            minU = Math.min(minU, uv[0]);
                            minV = Math.min(minV, uv[1]);
                            maxU = Math.max(maxU, uv[0]);
                            maxV = Math.max(maxV, uv[1]);
                        }
                        if (Number.isFinite(minU)) markUVRect(fill, minU, minV, maxU, maxV);
                    }
                }
            }
        }
        return maps;
    }

    function validateTextures(textures, copyPixels) {
        for (const texture of textures) {
            const name = texture?.name || texture?.uuid || '未命名贴图';
            if (texture.layers_enabled) {
                return { error: `贴图「${name}」启用了图层编辑，暂不支持自动重排 UV。请先合并图层。` };
            }
            if ((texture.frameCount || 1) > 1) {
                return { error: `贴图「${name}」是动画贴图，暂不支持自动重排 UV。` };
            }
            if (copyPixels && !(texture.img && texture.img.naturalWidth > 0)) {
                return { error: `贴图「${name}」尚未加载完成，无法复制像素。请等贴图加载后再试，或关闭“复制原 UV 像素”。` };
            }
        }
        return null;
    }

    function buildPlans(cubes, textures, occupancy, options) {
        const groups = new Map();
        let faceCount = 0;
        let boxCount = 0;
        const skipped = [];

        const ensureGroup = texture => {
            let group = groups.get(texture);
            if (!group) {
                group = { texture, tasks: [], metrics: textureMetrics(texture) };
                groups.set(texture, group);
            }
            return group;
        };

        for (const cube of cubes) {
            if (cube.box_uv) {
                const used = [...cubeTextures(cube)];
                if (!used.length) {
                    skipped.push({ cube, reason: '没有分配贴图' });
                    continue;
                }
                if (used.length > 1) {
                    return { error: `方块「${cube.name}」是盒式 UV，但多个面使用了不同贴图，暂不支持独立分配。` };
                }
                const texture = used[0];
                const size = boxTemplateSize(cube);
                if (size.width <= 0 || size.height <= 0) {
                    skipped.push({ cube, reason: '尺寸为 0' });
                    continue;
                }
                const group = ensureGroup(texture);
                group.tasks.push({
                    type: 'box',
                    cube,
                    texture,
                    width: size.width,
                    height: size.height,
                    sourceOffset: [cube.uv_offset[0], cube.uv_offset[1]],
                });
                boxCount++;
            } else {
                for (const key of faceKeys) {
                    const face = cube.faces?.[key];
                    if (!face?.uv || face.uv.length !== 4) continue;
                    const texture = faceTexture(face);
                    if (!texture) continue;
                    const [du, dv] = faceDimensions(cube, key);
                    const metrics = textureMetrics(texture);
                    const width = quantizedUVSize(du, metrics.ratioX);
                    const height = quantizedUVSize(dv, metrics.ratioY);
                    if (width <= 0 || height <= 0) {
                        skipped.push({ cube, face: key, reason: '面尺寸为 0' });
                        continue;
                    }
                    const group = ensureGroup(texture);
                    group.tasks.push({
                        type: 'face',
                        cube,
                        face,
                        key,
                        texture,
                        width,
                        height,
                        rotation: Number(face.rotation) || 0,
                        sourceUV: face.uv.slice(0, 4),
                    });
                    faceCount++;
                }
            }
        }

        if (!groups.size) return { error: '选中元素没有可分配的贴图 UV。' };

        const plans = [];
        for (const group of groups.values()) {
            if (!occupancy.has(group.texture)) occupancy.set(group.texture, {});
            const fill = occupancy.get(group.texture);
            const metrics = group.metrics;
            const sorted = group.tasks
                .map((task, index) => ({ task, index }))
                .sort((a, b) => (b.task.width * b.task.height) - (a.task.width * a.task.height) || a.index - b.index)
                .map(item => item.task);
            let extendX = metrics.uvWidth;
            let extendY = metrics.uvHeight;

            for (const task of sorted) {
                let spot = findEmptySpot(fill, task.width, task.height, options.padding);
                if (!spot) {
                    // Fallback: stack below everything already reserved instead of failing.
                    spot = { x: 0, y: Math.ceil(extendY) + 1 };
                }
                task.x = spot.x;
                task.y = spot.y;
                markCells(fill, spot.x, spot.y, task.width, task.height, options.padding);
                extendX = Math.max(extendX, spot.x + task.width);
                extendY = Math.max(extendY, spot.y + task.height);
            }

            const growNeeded = extendX > metrics.uvWidth + 1e-6 || extendY > metrics.uvHeight + 1e-6;
            if (growNeeded) {
                if (!options.grow) {
                    return { error: `贴图「${group.texture.name || ''}」剩余空间不足。请开启“空间不足时扩大贴图”，或清理部分 UV。` };
                }
                if (!Format.per_texture_uv_size) {
                    return { error: '当前工程使用共享 UV 空间，自动扩大贴图会改变整个项目的 UV 分辨率。请在 Bedrock 逐面 UV 工程中使用，或在选项中关闭扩大并清理空间。' };
                }
            }

            let newUVWidth = metrics.uvWidth;
            let newUVHeight = metrics.uvHeight;
            let newPixelWidth = metrics.pixelWidth;
            let newPixelHeight = metrics.pixelHeight;
            if (growNeeded) {
                const rawPixels = Math.max(
                    extendX * metrics.ratioX,
                    extendY * metrics.ratioY,
                    metrics.pixelWidth,
                    metrics.pixelHeight
                );
                const targetPixels = options.power2
                    ? nextPowerOfTwo(rawPixels, 16)
                    : Math.max(16, Math.ceil(rawPixels / 16) * 16);
                newPixelWidth = targetPixels;
                newPixelHeight = targetPixels;
                newUVWidth = targetPixels / metrics.ratioX;
                newUVHeight = targetPixels / metrics.ratioY;
            }

            plans.push({ group, tasks: sorted, metrics, growNeeded, newUVWidth, newUVHeight, newPixelWidth, newPixelHeight });
        }

        return { plans, faceCount, boxCount, skipped };
    }

    function clearTaskRect(ctx, task, metrics) {
        const x0 = Math.floor(task.x * metrics.ratioX);
        const y0 = Math.floor(task.y * metrics.ratioY);
        const x1 = Math.ceil((task.x + task.width) * metrics.ratioX);
        const y1 = Math.ceil((task.y + task.height) * metrics.ratioY);
        if (x1 > x0 && y1 > y0) ctx.clearRect(x0, y0, x1 - x0, y1 - y0);
    }

    // Mirrors TextureGenerator.drawCubeTexture: rotation and mirroring are baked into the copied pixels.
    function drawFacePixels(ctx, task, metrics) {
        const image = task.texture.img;
        if (!image?.naturalWidth) return false;
        const uv = task.sourceUV;
        const minU = Math.min(uv[0], uv[2]);
        const maxU = Math.max(uv[0], uv[2]);
        const minV = Math.min(uv[1], uv[3]);
        const maxV = Math.max(uv[1], uv[3]);
        const sourceWidth = (maxU - minU) * metrics.ratioX;
        const sourceHeight = (maxV - minV) * metrics.ratioY;
        if (sourceWidth <= 0 || sourceHeight <= 0) return false;

        const flipX = uv[0] > uv[2] ? -1 : 1;
        const flipY = uv[1] > uv[3] ? -1 : 1;
        let targetWidth = task.width;
        let targetHeight = task.height;
        if (task.rotation % 180) [targetWidth, targetHeight] = [targetHeight, targetWidth];

        const drawWidth = targetWidth * metrics.ratioX;
        const drawHeight = targetHeight * metrics.ratioY;
        const centerX = (task.x + task.width / 2) * metrics.ratioX;
        const centerY = (task.y + task.height / 2) * metrics.ratioY;

        ctx.save();
        ctx.translate(centerX, centerY);
        if (task.rotation) ctx.rotate(task.rotation * Math.PI / 180);
        if (flipX !== 1 || flipY !== 1) ctx.scale(flipX, flipY);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
            image,
            minU * metrics.ratioX,
            minV * metrics.ratioY,
            sourceWidth,
            sourceHeight,
            -drawWidth / 2,
            -drawHeight / 2,
            drawWidth,
            drawHeight
        );
        ctx.restore();
        return true;
    }

    function drawBoxPixels(ctx, task, metrics) {
        const image = task.texture.img;
        if (!image?.naturalWidth) return false;
        const sourceWidth = task.width * metrics.ratioX;
        const sourceHeight = task.height * metrics.ratioY;
        if (sourceWidth <= 0 || sourceHeight <= 0) return false;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(
            image,
            task.sourceOffset[0] * metrics.ratioX,
            task.sourceOffset[1] * metrics.ratioY,
            sourceWidth,
            sourceHeight,
            task.x * metrics.ratioX,
            task.y * metrics.ratioY,
            sourceWidth,
            sourceHeight
        );
        return true;
    }

    function applyPlan(plan, options) {
        const { group, tasks, metrics } = plan;
        const texture = group.texture;
        const canvas = document.createElement('canvas');
        const canvasWidth = Math.max(1, Math.round(plan.growNeeded ? plan.newPixelWidth : (metrics.pixelWidth || plan.newUVWidth * metrics.ratioX)));
        const canvasHeight = Math.max(1, Math.round(plan.growNeeded ? plan.newPixelHeight : (metrics.pixelHeight || plan.newUVHeight * metrics.ratioY)));
        canvas.width = canvasWidth;
        canvas.height = canvasHeight;
        const ctx = canvas.getContext('2d');
        ctx.imageSmoothingEnabled = false;

        if (texture.img && texture.img.naturalWidth > 0) {
            ctx.drawImage(texture.img, 0, 0, texture.img.naturalWidth, texture.img.naturalHeight);
        } else if (texture.canvas && texture.canvas.width > 0) {
            ctx.drawImage(texture.canvas, 0, 0);
        }

        let copied = 0;
        for (const task of tasks) {
            clearTaskRect(ctx, task, metrics);
            if (!options.copyPixels) continue;
            const ok = task.type === 'box'
                ? drawBoxPixels(ctx, task, metrics)
                : drawFacePixels(ctx, task, metrics);
            if (ok) copied++;
        }

        if (texture.mode === 'link' && typeof texture.convertToInternal === 'function') {
            texture.convertToInternal();
        }
        texture.updateSource(canvas.toDataURL());

        if (plan.growNeeded) {
            if (typeof TextureGenerator !== 'undefined' && typeof TextureGenerator.changeUVResolution === 'function') {
                TextureGenerator.changeUVResolution(plan.newUVWidth, plan.newUVHeight, texture);
            } else {
                texture.uv_width = plan.newUVWidth;
                texture.uv_height = plan.newUVHeight;
                texture.flags?.delete?.('update_uv_size_from_resolution');
                if (Format.per_texture_uv_size) {
                    Project.texture_width = plan.newUVWidth;
                    Project.texture_height = plan.newUVHeight;
                }
            }
        }

        for (const task of tasks) {
            if (task.type === 'box') {
                task.cube.uv_offset[0] = task.x;
                task.cube.uv_offset[1] = task.y;
                task.cube.autouv = 0;
            } else {
                const face = task.face;
                // Mirrors native applyUV: the copied pixels already contain rotation/mirroring.
                face.rotation = 0;
                face.uv = [task.x, task.y, task.x + task.width, task.y + task.height];
                face.uv_size = [task.width, task.height];
                task.cube.autouv = 0;
            }
            task.cube.preview_controller?.updateUV?.(task.cube);
        }

        return {
            texture,
            uvBefore: [metrics.uvWidth, metrics.uvHeight],
            uvAfter: [plan.newUVWidth, plan.newUVHeight],
            pixelsBefore: [metrics.pixelWidth, metrics.pixelHeight],
            pixelsAfter: [canvasWidth, canvasHeight],
            grown: plan.growNeeded,
            faces: tasks.filter(task => task.type === 'face').length,
            boxes: tasks.filter(task => task.type === 'box').length,
            copied,
        };
    }

    function run(options = {}) {
        const fail = message => {
            Blockbench.showQuickMessage(message, 3200);
            return { ok: false, error: message };
        };
        const settings = {
            mode: options.mode === 'assign' ? 'assign' : 'duplicate',
            copyPixels: options.copyPixels !== false,
            padding: options.padding === true,
            grow: options.grow !== false,
            power2: options.power2 !== false,
        };
        if (!Project || !Modes.edit) {
            return fail('请先打开工程并进入编辑模式。');
        }
        const nodes = selectedNodes();
        if (!nodes.length) {
            return fail('请先选中方块，或选中包含方块的组。');
        }
        const { cubes: sourceCubes, hasMesh } = collectCubes(nodes);
        if (hasMesh) {
            return fail('选中内容包含网格（Mesh）元素。本插件当前只支持方块；请先将网格转换为方块。');
        }
        if (!sourceCubes.length) {
            return fail('选中内容中没有方块。');
        }

        const textures = new Set();
        for (const cube of sourceCubes) {
            for (const texture of cubeTextures(cube)) textures.add(texture);
        }
        if (!textures.size) {
            return fail('选中的方块没有分配贴图，无法分配新 UV。');
        }
        const validation = validateTextures(textures, settings.copyPixels);
        if (validation) return fail(validation.error);

        const aspects = {
            outliner: settings.mode === 'duplicate',
            elements: settings.mode === 'assign' ? sourceCubes.slice() : [],
            groups: [],
            selection: true,
            textures: [...textures],
            bitmap: true,
            uv_only: settings.mode === 'assign',
        };

        Undo.initEdit(aspects);
        let targetCubes = sourceCubes;
        let newElements = [];
        const newGroups = [];
        try {
            if (settings.mode === 'duplicate') {
                const elementsBefore = new Set((Outliner.elements || []).map(element => element.uuid));
                const groupsBefore = new Set((typeof Group !== 'undefined' ? Group.all : []).map(group => group.uuid));
                for (const node of topSelectedNodes(nodes)) {
                    const copy = node.duplicate();
                    if (isGroup(copy)) copy.multiSelect?.();
                }
                newElements = (Outliner.elements || []).filter(element => !elementsBefore.has(element.uuid));
                targetCubes = newElements.filter(element => isCube(element));
                for (const group of (typeof Group !== 'undefined' ? Group.all : [])) {
                    if (!groupsBefore.has(group.uuid)) newGroups.push(group);
                }
                if (typeof updateSelection === 'function') updateSelection();
                if (!targetCubes.length) throw new Error('复制后没有找到新的方块。');
            }

            const occupancy = buildOccupancy([...textures]);
            const built = buildPlans(targetCubes, textures, occupancy, settings);
            if (built.error) throw new Error(built.error);

            const applied = [];
            for (const plan of built.plans) applied.push(applyPlan(plan, settings));
            if (!applied.length) throw new Error('没有需要重排的面 UV。');

            aspects.elements = settings.mode === 'duplicate'
                ? newElements
                : [...new Set([...aspects.elements, ...targetCubes])];
            aspects.groups = newGroups;
            Undo.finishEdit(settings.mode === 'duplicate' ? '复制元素并分配新 UV' : '为选中元素分配新 UV', aspects);

            Canvas.updateAllUVs?.();
            Canvas.updatePixelGrid?.();
            UVEditor.loadData?.();
            Canvas.updateAll?.();

            const result = {
                ok: true,
                mode: settings.mode,
                cubes: targetCubes.length,
                faces: applied.reduce((sum, item) => sum + item.faces, 0),
                boxes: applied.reduce((sum, item) => sum + item.boxes, 0),
                copiedFaces: applied.reduce((sum, item) => sum + item.copied, 0),
                textures: applied.map(item => ({
                    name: item.texture.name,
                    uuid: item.texture.uuid,
                    uvBefore: item.uvBefore,
                    uvAfter: item.uvAfter,
                    pixelsBefore: item.pixelsBefore,
                    pixelsAfter: item.pixelsAfter,
                    grown: item.grown,
                })),
                skipped: built.skipped.length,
            };
            const grown = applied.filter(item => item.grown).length;
            Blockbench.showQuickMessage(
                `${settings.mode === 'duplicate' ? '已复制' : '已重排'} ${targetCubes.length} 个方块 · ${result.faces + result.boxes} 组 UV` +
                `${grown ? ` · ${grown} 张贴图已扩展` : ''}`,
                2600
            );
            return result;
        } catch (error) {
            Undo.cancelEdit(true);
            console.error('[copy_element_custom_uv]', error);
            return fail(error?.message || String(error));
        }
    }

    function openOptionsDialog() {
        const dialog = new Dialog('copy_element_custom_uv_options', {
            title: '复制元素并分配新 UV',
            width: 460,
            form: {
                copy_pixels: {
                    label: '复制原 UV 像素',
                    type: 'checkbox',
                    value: true,
                    description: '把原 UV 区域的贴图内容复制到新区域。关闭后新区域保持透明，适合直接重新上色。',
                },
                padding: {
                    label: '预留 1 UV 单位间隔',
                    type: 'checkbox',
                    value: false,
                    description: '与 Blockbench 新建纹理模板的 Padding 选项一致，避免新区域与旧内容贴太近。',
                },
                grow: {
                    label: '空间不足时扩大贴图',
                    type: 'checkbox',
                    value: true,
                    description: '按原生规则扩展为 2 的幂尺寸，并同步更新贴图 UV 尺寸。',
                },
                power2: {
                    label: '扩展尺寸取 2 的幂',
                    type: 'checkbox',
                    value: true,
                    description: '关闭后按 16 的倍数向上取整。',
                },
            },
            onConfirm(result) {
                dialog.hide();
                run({
                    mode: 'duplicate',
                    copyPixels: result.copy_pixels,
                    padding: result.padding,
                    grow: result.grow,
                    power2: result.power2,
                });
                return false;
            },
        });
        dialog.show();
    }

    let actions = [];
    let mcpQueueEntry = null;
    const mcpDisposers = [];

    function installMcpBridge() {
        if (typeof globalThis === 'undefined') return;
        if (globalThis.MCP_QUEUE == null) globalThis.MCP_QUEUE = [];
        if (!Array.isArray(globalThis.MCP_QUEUE)) return;
        const entry = {
            plugin: 'copy_element_custom_uv',
            setup(mcp) {
                if (!mcp?.z?.object || typeof mcp.registerTool !== 'function') return;
                const json = data => typeof mcp.createJsonResult === 'function'
                    ? mcp.createJsonResult(data)
                    : { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] };
                const register = options => {
                    try {
                        const dispose = mcp.registerTool(options);
                        if (typeof dispose === 'function') mcpDisposers.push(dispose);
                    } catch (error) {
                        console.warn('[copy_element_custom_uv] MCP 工具注册失败', error);
                    }
                };
                register({
                    name: 'copy_element_custom_uv_run',
                    description: '复制选中方块/组并为其分配独立的新 UV 区域，或对选中方块原位重排 UV。新区域按 Blockbench 新建纹理模板的原生规则排布：面尺寸像素量化、已用 UV 占用标记、面积优先扫描排布、可选扩图，并可复制原 UV 像素。',
                    parameters: mcp.z.object({
                        mode: mcp.z.enum(['duplicate', 'assign']).default('duplicate').describe('duplicate 复制后分配；assign 只对当前选中方块原位重排 UV'),
                        copyPixels: mcp.z.boolean().default(true).describe('是否把原 UV 区域的像素复制到新区域'),
                        padding: mcp.z.boolean().default(false).describe('新区域四周是否预留 1 UV 单位的间隔'),
                        grow: mcp.z.boolean().default(true).describe('空间不足时是否扩大贴图'),
                        power2: mcp.z.boolean().default(true).describe('扩大贴图时是否取 2 的幂尺寸（关闭则按 16 的倍数）'),
                    }),
                    annotations: { title: '复制元素并分配新 UV' },
                    execute(args) {
                        return json(run(args || {}));
                    },
                });
                try {
                    const disposeDuplicate = mcp.exposeAction('copy_element_custom_uv_duplicate', {
                        name: 'copy_element_custom_uv_duplicate_panel',
                        description: '复制当前选中方块/组并分配独立 UV（默认选项）。',
                        annotations: { title: '复制元素并分配新 UV' },
                    });
                    if (typeof disposeDuplicate === 'function') mcpDisposers.push(disposeDuplicate);
                    const disposeAssign = mcp.exposeAction('copy_element_custom_uv_assign', {
                        name: 'copy_element_custom_uv_assign_panel',
                        description: '对当前选中方块原位分配独立 UV，不复制元素。',
                        annotations: { title: '为选中元素分配新 UV' },
                    });
                    if (typeof disposeAssign === 'function') mcpDisposers.push(disposeAssign);
                } catch (error) {
                    console.warn('[copy_element_custom_uv] MCP 动作暴露失败', error);
                }
            },
        };
        globalThis.MCP_QUEUE.push(entry);
        mcpQueueEntry = entry;
    }

    function removeMcpBridge() {
        if (mcpQueueEntry && Array.isArray(globalThis.MCP_QUEUE)) {
            const index = globalThis.MCP_QUEUE.indexOf(mcpQueueEntry);
            if (index >= 0) globalThis.MCP_QUEUE.splice(index, 1);
        }
        mcpQueueEntry = null;
        for (const dispose of mcpDisposers.splice(0)) {
            try { dispose(); } catch (error) { console.warn('[copy_element_custom_uv] MCP 工具注销失败', error); }
        }
    }

    if (typeof BBPlugin === 'undefined' && typeof Plugin === 'undefined') {
        if (typeof module !== 'undefined') {
            module.exports = {
                run,
                quantizedUVSize,
                nextPowerOfTwo,
                findEmptySpot,
                markUVRect,
                buildOccupancy,
                boxTemplateSize,
                faceDimensions,
            };
        }
        return;
    }

    const host = typeof BBPlugin !== 'undefined' ? BBPlugin : Plugin;
    host.register('copy_element_custom_uv', {
        title: '复制元素自定义UV',
        author: 'Codex',
        description: '复制方块或组时自动为新方块分配独立、不重叠的新 UV 区域，并复制原贴图像素；规则对齐 Blockbench 新建纹理模板（像素量化、面积优先扫描排布、可选扩图）。也可对选中方块原位重排 UV。',
        version: '1.0.0',
        min_version: '5.2.0',
        variant: 'both',
        icon: 'content_copy',
        onload() {
            const condition = () => Project && Modes.edit && selectionCount() > 0;
            const addAction = (id, name, icon, click) => {
                const action = new Action(id, { name, icon, condition, click });
                actions.push(action);
                MenuBar.addAction(action, 'tools');
            };
            addAction('copy_element_custom_uv_duplicate', '复制元素并分配新 UV', 'content_copy', () => run({ mode: 'duplicate' }));
            addAction('copy_element_custom_uv_duplicate_options', '复制元素并分配新 UV（选项…）', 'content_copy', openOptionsDialog);
            addAction('copy_element_custom_uv_assign', '为选中元素分配新 UV', 'aspect_ratio', () => run({ mode: 'assign' }));
            installMcpBridge();
            if (typeof window !== 'undefined') {
                window.CopyElementCustomUV = {
                    run,
                    quantizedUVSize,
                    nextPowerOfTwo,
                };
            }
        },
        onunload() {
            removeMcpBridge();
            while (actions.length) actions.pop().delete();
            if (typeof window !== 'undefined' && window.CopyElementCustomUV) delete window.CopyElementCustomUV;
        },
    });
})();
