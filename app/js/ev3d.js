/*
 * Interactive exploded EV (Three.js r149, vendored in app/vendor). Every mesh is tagged with the BOM system and
 * library subsystem it stands for, so clicking the model selects the part of the bill of materials you mean.
 *
 *   var v = EVTN.ev3d.get();            // one persistent viewer for the session (one WebGL context)
 *   v.mount(hostElement);               // (re)attach after each view render
 *   v.update({ systems, selection: {sys, sub}, colorOf(sys, sub) -> "#hex" | null, describe(sys, sub) -> html })
 *   v.on("pick", fn({sys, sub}));  v.setExplode(0..1, animate);  v.zoom(f);  v.resetView();
 *
 * Without WebGL the same model is drawn as a clickable side-view SVG schematic.
 */
(function () {
  "use strict";
  var EVTN = (window.EVTN = window.EVTN || {});
  var THREE = window.THREE;
  var inst = null;

  /* ------------------------------------------------------------------ model */
  function V(x, y, z) { return new THREE.Vector3(x, y, z); }
  var SHELL = [0, 2.2, 0], INTERIOR = [0, 1.05, 0];
  function add3(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }

  function buildModel() {
    var root = new THREE.Group(), parts = [];
    function part(geo, sys, sub, label, pos, off, o) {
      o = o || {};
      var mat = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: o.glass ? 0.15 : 0.58, metalness: o.metal ? 0.35 : 0.06, transparent: true, opacity: 1 });
      var m = new THREE.Mesh(geo, mat);
      m.position.copy(pos);
      if (o.rot) m.rotation.set(o.rot[0] || 0, o.rot[1] || 0, o.rot[2] || 0);
      m.userData = { sys: sys, sub: sub, label: label, base: pos.clone(), off: V(off[0], off[1], off[2]), tint: o.tint || 0, glass: !!o.glass, anchor: !!o.anchor };
      if (o.edges !== false && !o.glass) {
        var em = new THREE.LineBasicMaterial({ color: 0x0f2236, transparent: true, opacity: 0.22 });
        var e = new THREE.LineSegments(new THREE.EdgesGeometry(geo, 28), em);
        e.raycast = function () {};
        m.add(e);
        m.userData.edge = e;
      }
      root.add(m);
      parts.push(m);
      return m;
    }
    function box(w, h, d) { return new THREE.BoxGeometry(w, h, d); }
    function cylZ(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 24); g.rotateX(Math.PI / 2); return g; }
    function cylX(r, len, seg) { var g = new THREE.CylinderGeometry(r, r, len, seg || 24); g.rotateZ(Math.PI / 2); return g; }
    function tube(pts, r) { return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map(function (p) { return V(p[0], p[1], p[2]); })), Math.max(16, pts.length * 12), r, 8, false); }
    function extrude(shape, depth, bevel) {
      var g = new THREE.ExtrudeGeometry(shape, { depth: depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel * 0.8, bevelSegments: 3, curveSegments: 20 });
      g.translate(0, 0, -depth / 2);
      return g;
    }
    var XF = 1.42, XR = -1.48, WR = 0.36, TZ = 0.80;

    /* ---- body: shell, roof, glass, closures, exterior ---- */
    var s = new THREE.Shape();
    s.moveTo(-2.30, 0.34);
    s.lineTo(-1.95, 0.34);
    s.absarc(XR, 0.38, 0.47, Math.PI, 0, true);
    s.lineTo(-1.01, 0.30);
    s.lineTo(0.95, 0.30);
    s.absarc(XF, 0.38, 0.47, Math.PI, 0, true);
    s.lineTo(1.89, 0.32);
    s.lineTo(2.22, 0.32);
    s.quadraticCurveTo(2.40, 0.34, 2.40, 0.55);
    s.quadraticCurveTo(2.39, 0.74, 2.20, 0.80);
    s.lineTo(1.30, 0.94);
    s.lineTo(-1.80, 1.00);
    s.quadraticCurveTo(-2.25, 1.00, -2.33, 0.86);
    s.quadraticCurveTo(-2.40, 0.62, -2.34, 0.45);
    s.lineTo(-2.30, 0.34);
    part(extrude(s, 1.78, 0.06), "body", "Body-in-white", "Body-in-white shell", V(0, 0, 0), SHELL, { tint: 0.45 });
    var rf = new THREE.Shape();
    rf.moveTo(0.30, 1.47);
    rf.quadraticCurveTo(-0.45, 1.58, -1.15, 1.52);
    rf.lineTo(-1.15, 1.555);
    rf.quadraticCurveTo(-0.45, 1.615, 0.30, 1.505);
    rf.lineTo(0.30, 1.47);
    part(extrude(rf, 1.38, 0.02), "body", "Body-in-white", "Roof panel", V(0, 0, 0), SHELL, { tint: 0.35, anchor: true });
    var gh = new THREE.Shape();
    gh.moveTo(1.30, 0.935);
    gh.quadraticCurveTo(0.80, 1.30, 0.30, 1.47);
    gh.quadraticCurveTo(-0.45, 1.58, -1.15, 1.52);
    gh.quadraticCurveTo(-1.65, 1.40, -1.92, 0.995);
    gh.lineTo(1.30, 0.935);
    part(extrude(gh, 1.50, 0.05), "body", "Glazing", "Windscreen, side and rear glass", V(0, 0, 0), SHELL, { glass: true });
    [[0.45, 0.66, 1.0, 0.60], [-0.525, 0.67, 0.91, 0.60]].forEach(function (d, i) {
      [-1, 1].forEach(function (sd) {
        part(box(d[2], d[3], 0.03), "body", "Closures", (i ? "Rear" : "Front") + " door", V(d[0], d[1], sd * 0.975), add3(SHELL, [0, 0, sd * 0.55]), { tint: 0.25 });
        part(cylZ(0.045, 0.03, 16), "adas", "Audio", "Door speaker", V(d[0] + 0.15, 0.50, sd * 0.955), add3(SHELL, [0, 0, sd * 0.47]), {});
      });
    });
    part(box(0.90, 0.025, 1.56), "body", "Closures", "Front hood (frunk lid)", V(1.76, 0.885, 0), add3(SHELL, [0.35, 0.35, 0]), { rot: [0, 0, -0.152], tint: 0.25 });
    part(box(0.03, 0.40, 1.50), "body", "Closures", "Liftgate", V(-2.37, 0.70, 0), add3(SHELL, [-0.35, 0.22, 0]), { rot: [0, 0, 0.22], tint: 0.25 });
    part(box(0.16, 0.24, 1.86), "body", "Exterior", "Front bumper fascia", V(2.34, 0.45, 0), add3(SHELL, [0.45, 0, 0]), { tint: 0.1 });
    part(box(0.16, 0.24, 1.86), "body", "Exterior", "Rear bumper fascia", V(-2.34, 0.46, 0), add3(SHELL, [-0.45, 0, 0]), { tint: 0.1 });
    [-1, 1].forEach(function (sd) {
      part(box(0.06, 0.06, 0.40), "body", "Exterior", "LED headlamp", V(2.34, 0.73, sd * 0.62), add3(SHELL, [0.45, 0, sd * 0.1]), { tint: -0.15 });
      part(box(0.10, 0.06, 0.12), "body", "Exterior", "Side mirror", V(1.10, 1.02, sd * 1.01), add3(SHELL, [0, 0, sd * 0.35]), { tint: 0.1 });
      part(box(0.05, 0.05, 0.07), "adas", "Sensors", "Side camera", V(1.25, 0.84, sd * 0.975), add3(SHELL, [0, 0, sd * 0.42]), {});
      part(box(0.04, 0.06, 0.08), "adas", "Sensors", "Corner radar", V(2.30, 0.44, sd * 0.86), add3(SHELL, [0.55, 0, sd * 0.12]), {});
      part(box(0.04, 0.06, 0.08), "adas", "Sensors", "Corner radar", V(-2.30, 0.44, sd * 0.86), add3(SHELL, [-0.55, 0, sd * 0.12]), {});
      part(cylX(0.022, 1.55, 10), "body", "Safety", "Curtain airbag", V(-0.40, 1.33, sd * 0.70), SHELL, {});
    });
    part(box(0.04, 0.05, 1.50), "body", "Exterior", "Rear light bar", V(-2.37, 0.88, 0), add3(SHELL, [-0.40, 0, 0]), { tint: -0.2 });
    part(box(0.03, 0.08, 0.12), "adas", "Sensors", "Front radar", V(2.43, 0.48, 0), add3(SHELL, [0.62, 0, 0]), {});
    part(box(0.10, 0.05, 0.16), "adas", "Sensors", "Forward camera module", V(0.40, 1.40, 0), add3(SHELL, [0, -0.12, 0]), {});
    part(box(0.05, 0.05, 0.07), "adas", "Sensors", "Rear camera", V(-2.37, 0.98, 0), add3(SHELL, [-0.42, 0, 0]), {});
    var fin = new THREE.Shape();
    fin.moveTo(0, 0); fin.lineTo(-0.20, 0); fin.quadraticCurveTo(-0.18, 0.06, -0.02, 0.07); fin.lineTo(0, 0);
    part(extrude(fin, 0.05, 0.01), "adas", "Connectivity", "Telematics unit + shark-fin antenna", V(-0.95, 1.585, 0), add3(SHELL, [0, 0.2, 0]), {});
    part(cylZ(0.06, 0.03, 20), "charging", "Charge port", "Charge port (inlet + door)", V(-1.80, 0.86, -0.975), add3(SHELL, [0, 0, -0.32]), { anchor: false });
    part(tube([[1.95, 0.56, -0.62], [1.10, 0.42, -0.72], [-0.6, 0.42, -0.74], [-1.65, 0.50, -0.70], [-1.80, 0.95, -0.66]], 0.014), "body", "Electrical", "Low-voltage wiring harness", V(0, 0, 0), SHELL, { edges: false });

    /* ---- interior + cockpit ---- */
    [-1, 1].forEach(function (sd) {
      part(box(0.50, 0.12, 0.50), "body", "Interior", "Front seat", V(0.05, 0.52, sd * 0.40), INTERIOR, { tint: 0.1 });
      part(box(0.12, 0.60, 0.48), "body", "Interior", "Front seat back", V(-0.22, 0.86, sd * 0.40), INTERIOR, { rot: [0, 0, 0.15], tint: 0.1 });
    });
    part(box(0.50, 0.12, 1.30), "body", "Interior", "Rear bench", V(-0.95, 0.54, 0), INTERIOR, { tint: 0.1 });
    part(box(0.12, 0.56, 1.30), "body", "Interior", "Rear seat back", V(-1.22, 0.86, 0), INTERIOR, { rot: [0, 0, 0.2], tint: 0.1 });
    part(box(0.32, 0.20, 1.55), "body", "Interior", "Instrument panel", V(1.02, 0.86, 0), INTERIOR, { tint: 0.2 });
    var sw = new THREE.TorusGeometry(0.17, 0.022, 10, 36).rotateY(Math.PI / 2).rotateZ(0.4);
    part(sw, "body", "Steering", "Steering wheel", V(0.64, 1.00, -0.40), INTERIOR, {});
    part(cylZ(0.06, 0.05, 20).rotateY(Math.PI / 2).rotateZ(0.4), "body", "Safety", "Driver airbag module", V(0.64, 1.00, -0.40), add3(INTERIOR, [-0.06, 0.04, 0]), {});
    part(box(0.14, 0.06, 0.30), "body", "Safety", "Passenger airbag", V(0.98, 0.98, 0.40), add3(INTERIOR, [0, 0.10, 0]), {});
    part(box(0.03, 0.21, 0.36), "adas", "Displays", "Centre touch display", V(0.80, 1.06, 0.02), add3(INTERIOR, [-0.1, 0.18, 0]), { rot: [0, 0, 0.25], anchor: true });
    part(box(0.02, 0.08, 0.26), "adas", "Displays", "Driver display (cluster)", V(0.86, 1.04, -0.40), add3(INTERIOR, [-0.05, 0.16, 0]), { rot: [0, 0, 0.2] });
    part(box(0.14, 0.10, 0.22), "adas", "Infotainment", "Infotainment head unit", V(0.94, 0.88, 0.02), add3(INTERIOR, [0.18, 0.05, 0]), {});
    part(box(0.24, 0.05, 0.20), "adas", "Compute", "ADAS domain controller", V(0.92, 0.66, 0.48), add3(INTERIOR, [0.1, -0.05, 0.25]), {});
    part(box(0.16, 0.05, 0.12), "adas", "E/E architecture", "Front zone controller", V(1.30, 0.55, -0.55), add3(INTERIOR, [0.2, -0.1, -0.1]), {});
    part(box(0.16, 0.05, 0.12), "adas", "E/E architecture", "Rear zone controller", V(-1.65, 0.62, 0.55), add3(INTERIOR, [-0.2, -0.1, 0.1]), {});
    part(box(0.30, 0.25, 0.70), "thermal", "Cabin", "HVAC module", V(1.14, 0.70, 0), add3(INTERIOR, [0.32, 0, 0]), {});

    /* ---- battery pack (skateboard) ---- */
    var PX = -0.06, PL = 2.30, PW = 1.46;
    part(box(PL, 0.02, PW), "battery", "Pack structure", "Pack tray (enclosure)", V(PX, 0.19, 0), [0, -0.22, 0], { tint: 0.15 });
    part(box(PL, 0.12, 0.02), "battery", "Pack structure", "Pack side wall", V(PX, 0.25, PW / 2), [0, -0.22, 0.05], { tint: 0.15 });
    part(box(PL, 0.12, 0.02), "battery", "Pack structure", "Pack side wall", V(PX, 0.25, -PW / 2), [0, -0.22, -0.05], { tint: 0.15 });
    part(box(0.02, 0.12, PW), "battery", "Pack structure", "Pack end wall", V(PX + PL / 2, 0.25, 0), [0.05, -0.22, 0], { tint: 0.15 });
    part(box(0.02, 0.12, PW), "battery", "Pack structure", "Pack end wall", V(PX - PL / 2, 0.25, 0), [-0.05, -0.22, 0], { tint: 0.15 });
    part(box(PL, 0.015, PW), "battery", "Pack structure", "Pack lid", V(PX, 0.318, 0), [0, 0.62, 0], { tint: 0.3, anchor: true });
    part(box(PL - 0.1, 0.012, PW - 0.06), "battery", "Pack thermal", "Cooling plate + thermal interface", V(PX, 0.205, 0), [0, -0.09, 0], { tint: -0.05 });
    var cellGeo = new THREE.BoxGeometry(0.034, 0.088, 0.60), cellMat = new THREE.MeshStandardMaterial({ color: 0xcccccc, roughness: 0.5, metalness: 0.1, transparent: true, opacity: 1 });
    var cells = new THREE.InstancedMesh(cellGeo, cellMat, 96), mtx = new THREE.Matrix4(), ci = 0;
    for (var mi = 0; mi < 4; mi++) {
      [-1, 1].forEach(function (sd) {
        var mx = PX - 0.84 + mi * 0.56;
        part(box(0.02, 0.10, 0.64), "battery", "Modules", "Module end plate", V(mx - 0.25, 0.262, sd * 0.36), [-0.03, 0.06, 0], { tint: 0.1 });
        part(box(0.02, 0.10, 0.64), "battery", "Modules", "Module end plate", V(mx + 0.25, 0.262, sd * 0.36), [0.03, 0.06, 0], { tint: 0.1 });
        part(box(0.46, 0.008, 0.10), "battery", "Modules", "Cell-contacting system (busbars)", V(mx, 0.318, sd * 0.36), [0, 0.30, 0], { tint: -0.1, edges: false });
        part(box(0.10, 0.02, 0.06), "battery", "BMS", "BMS cell-monitoring board", V(mx, 0.33, sd * 0.36 + sd * 0.22), [0, 0.38, 0], {});
        for (var c = 0; c < 12; c++) { mtx.makeTranslation(mx - 0.22 + c * 0.04, 0.26, sd * 0.36); cells.setMatrixAt(ci++, mtx); }
      });
    }
    cells.instanceMatrix.needsUpdate = true;
    cells.position.set(0, 0, 0);
    cells.userData = { sys: "battery", sub: "Cells", label: "Li-ion cells (96 shown)", base: V(0, 0, 0), off: V(0, 0.18, 0), tint: 0, instanced: true };
    root.add(cells); parts.push(cells);
    part(box(0.24, 0.035, 0.18), "battery", "BMS", "BMS main controller", V(PX - 0.95, 0.335, 0.0), [0, 0.45, 0], {});
    part(box(0.22, 0.10, 0.22), "battery", "BMS", "Battery disconnect unit", V(PX + 1.0, 0.26, -0.48), [0.15, 0.42, 0], {});
    part(cylX(0.025, 0.08, 12), "battery", "BMS", "HV pyro-fuse", V(PX + 1.0, 0.26, -0.30), [0.15, 0.42, 0], {});
    part(tube([[PX - 1.05, 0.322, 0.62], [PX, 0.322, 0.64], [PX + 1.02, 0.322, 0.5], [PX + 1.02, 0.30, -0.36]], 0.012), "battery", "Pack harness", "Pack internal harness", V(0, 0, 0), [0, 0.24, 0], { edges: false });
    part(tube([[PX - 1.05, 0.322, -0.62], [PX, 0.322, -0.64], [PX + 0.9, 0.322, -0.60]], 0.012), "battery", "Pack harness", "Pack internal harness", V(0, 0, 0), [0, 0.24, 0], { edges: false });
    part(box(0.25, 0.17, 0.18), "battery", "LV battery", "12 V auxiliary battery", V(1.78, 0.56, 0.48), [0.45, 0.35, 0.1], {});

    /* ---- rear drive unit ---- */
    var RDU = [-0.62, 0, 0];
    part(cylZ(0.135, 0.32, 32), "powertrain", "E-motor", "E-motor (stator, rotor, magnets)", V(XR, 0.38, 0.14), add3(RDU, [0, 0, 0.24]), { metal: true });
    part(cylZ(0.07, 0.04, 20), "powertrain", "E-motor", "Resolver (rotor position sensor)", V(XR, 0.38, 0.32), add3(RDU, [0, 0, 0.34]), {});
    part(box(0.34, 0.30, 0.20), "powertrain", "Reduction drive", "Reduction gearbox + differential", V(XR, 0.38, -0.14), add3(RDU, [0, 0, -0.20]), { metal: true });
    [-1, 1].forEach(function (sd) {
      part(cylZ(0.025, 0.50, 12), "powertrain", "Reduction drive", "Half-shaft", V(XR, 0.37, sd * 0.47), add3(RDU, [0, 0, sd * 0.32]), { metal: true });
    });
    part(box(0.30, 0.09, 0.26), "powertrain", "Power electronics", "Traction inverter", V(XR + 0.06, 0.585, 0.08), add3(RDU, [0, 0.34, 0]), { anchor: true });
    part(cylX(0.04, 0.10, 16), "powertrain", "E-drive cooling", "E-drive oil pump", V(XR + 0.22, 0.27, -0.22), add3(RDU, [0.08, -0.12, -0.1]), {});
    part(box(0.10, 0.08, 0.14), "powertrain", "E-drive cooling", "Oil cooler", V(XR - 0.22, 0.30, -0.24), add3(RDU, [-0.08, -0.12, -0.1]), {});

    /* ---- charging + power electronics ---- */
    part(box(0.34, 0.09, 0.28), "charging", "On-board charging", "On-board charger 11 kW", V(-2.00, 0.56, 0.28), [-0.95, 0.95, 0.05], { anchor: true });
    part(box(0.26, 0.08, 0.22), "charging", "Power conversion", "DC-DC converter", V(-2.00, 0.56, -0.20), [-0.95, 0.95, -0.05], {});
    part(box(0.22, 0.10, 0.18), "charging", "HV distribution", "HV junction box (PDU)", V(1.22, 0.40, 0.24), [0.25, 0.50, 0], {});
    part(tube([[0.98, 0.32, -0.48], [1.12, 0.38, -0.1], [1.20, 0.40, 0.18]], 0.02), "charging", "HV distribution", "HV cable (pack to PDU)", V(0, 0, 0), [0.12, 0.30, 0], { edges: false });
    part(tube([[-1.18, 0.30, 0.10], [-1.30, 0.45, 0.10], [-1.42, 0.56, 0.08]], 0.02), "charging", "HV distribution", "HV cable (pack to inverter)", V(0, 0, 0), [-0.3, 0.14, 0], { edges: false });
    part(tube([[-1.20, 0.30, 0.35], [-1.60, 0.50, 0.32], [-1.86, 0.56, 0.28]], 0.02), "charging", "HV distribution", "HV cable (pack to charger)", V(0, 0, 0), [-0.45, 0.45, 0], { edges: false });

    /* ---- thermal ---- */
    part(box(0.06, 0.30, 1.10), "thermal", "Front end", "Radiator + condenser", V(2.08, 0.52, 0), [1.05, 0, 0], { anchor: true });
    [-1, 1].forEach(function (sd) { part(cylX(0.15, 0.04, 28), "thermal", "Front end", "Cooling fan", V(2.02, 0.52, sd * 0.26), [0.98, 0, 0], {}); });
    part(cylZ(0.075, 0.22, 24), "thermal", "Refrigerant", "Electric A/C compressor", V(1.78, 0.42, -0.42), [0.70, 0.22, 0], { metal: true });
    part(tube([[1.78, 0.48, -0.30], [1.95, 0.55, -0.1], [2.02, 0.60, 0.2], [1.60, 0.66, 0.30], [1.30, 0.70, 0.20]], 0.012), "thermal", "Refrigerant", "Refrigerant lines (aluminium)", V(0, 0, 0), [0.55, 0.15, 0], { edges: false });
    part(box(0.16, 0.12, 0.12), "thermal", "Battery thermal", "Battery chiller", V(1.56, 0.45, 0.06), [0.55, 0.42, 0], {});
    part(box(0.14, 0.08, 0.14), "thermal", "Battery thermal", "HV coolant heater (PTC)", V(1.56, 0.45, 0.34), [0.55, 0.42, 0.05], {});
    [-0.04, -0.17].forEach(function (z) { part(cylX(0.045, 0.10, 16), "thermal", "Coolant loop", "Electric coolant pump", V(1.66, 0.40, z), [0.62, 0.30, 0], {}); });
    part(cylX(0.07, 0.06, 20).rotateZ(Math.PI / 2), "thermal", "Coolant loop", "Multi-way coolant valve", V(1.62, 0.55, -0.06), [0.62, 0.32, 0], {});
    part(tube([[1.60, 0.40, 0.10], [1.40, 0.34, 0.20], [1.12, 0.30, 0.20]], 0.016), "thermal", "Coolant loop", "Coolant hoses", V(0, 0, 0), [0.45, 0.25, 0], { edges: false });

    /* ---- chassis: wheels, brakes, suspension, steering ---- */
    [XF, XR].forEach(function (x) {
      [-1, 1].forEach(function (sd) {
        var tyre = new THREE.TorusGeometry(0.28, 0.085, 14, 44);
        part(tyre, "body", "Wheels & tyres", "Tyre", V(x, WR, sd * TZ), [0, 0, sd * 0.62], { tint: -0.55, edges: false });
        part(cylZ(0.21, 0.16, 32), "body", "Wheels & tyres", "Alloy wheel", V(x, WR, sd * TZ), [0, 0, sd * 0.62], { tint: 0.35, metal: true });
        part(cylZ(0.16, 0.025, 28), "body", "Brakes", "Brake disc", V(x, WR, sd * 0.66), [0, 0, sd * 0.38], { metal: true });
        part(box(0.08, 0.12, 0.06), "body", "Brakes", "Brake caliper", V(x - 0.13, WR + 0.08, sd * 0.645), [0, 0, sd * 0.38], { rot: [0, 0, 0.6] });
        part(new THREE.CylinderGeometry(0.035, 0.035, 0.42, 12), "body", "Suspension", "Strut / damper", V(x, 0.62, sd * 0.58), [0, 0, sd * 0.18], { metal: true });
        var helix = [];
        for (var k = 0; k <= 48; k++) { var a = k / 48 * Math.PI * 10; helix.push([x + Math.cos(a) * 0.065, 0.50 + k / 48 * 0.24, sd * 0.58 + Math.sin(a) * 0.065]); }
        part(tube(helix, 0.011), "body", "Suspension", "Coil spring", V(0, 0, 0), [0, 0, sd * 0.18], { edges: false });
        part(box(0.08, 0.03, 0.42), "body", "Suspension", "Lower control arm", V(x, 0.28, sd * 0.48), [0, 0, sd * 0.14], {});
      });
    });
    part(cylZ(0.035, 1.10, 14), "body", "Steering", "Electric power steering rack", V(XF - 0.20, 0.40, 0), [0.22, 0.05, 0], { metal: true });

    return { root: root, parts: parts };
  }

  /* ------------------------------------------------------------------ colours */
  function cssVar(name, fallback) {
    var v = getComputedStyle(document.documentElement).getPropertyValue(name);
    return (v && v.trim()) || fallback;
  }
  function isDark() {
    var t = document.documentElement.getAttribute("data-theme");
    if (t) return t === "dark";
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches);
  }
  function shade(hex, tint) {
    var c = new THREE.Color(hex);
    if (tint > 0) c.lerp(new THREE.Color(0xffffff), tint);
    else if (tint < 0) c.lerp(new THREE.Color(0x0b0f14), -tint);
    return c;
  }

  /* ------------------------------------------------------------------ viewer */
  // Probe for WebGL first, so browsers without it fall back to the 2D view without renderer errors in the console.
  function webglOK() {
    try {
      var c = document.createElement("canvas");
      var gl = window.WebGLRenderingContext && (c.getContext("webgl2") || c.getContext("webgl") || c.getContext("experimental-webgl"));
      if (!gl) return false;
      var lose = gl.getExtension("WEBGL_lose_context");
      if (lose) lose.loseContext();
      return true;
    } catch (e) { return false; }
  }
  function Viewer() {
    var self = this;
    this.listeners = {};
    this.state = { selection: { sys: null, sub: null }, colorOf: null, describe: null, systems: [] };
    this.explode = { t: 0, target: 0.85, from: 0, start: 0, dur: 0 };
    this.cam = { theta: 0.95, phi: 1.18, r: 11, target: V(0.15, 1.45, 0), tTarget: V(0.15, 1.45, 0), tR: 11 };
    this.reduced = !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    this.el = document.createElement("div");
    this.el.className = "ev3d";
    this.el.innerHTML = '<div class="ev3d-labels" aria-hidden="false"></div><div class="ev3d-tip" role="tooltip" hidden></div><div class="ev3d-hint" hidden>Hold Ctrl (⌘ on Mac) and scroll to zoom</div>';
    this.labels = this.el.querySelector(".ev3d-labels");
    this.tip = this.el.querySelector(".ev3d-tip");
    this.hint = this.el.querySelector(".ev3d-hint");
    this.model = THREE ? buildModel() : null;
    this.mode = "none";
    if (this.model) {
      if (webglOK()) {
        try {
          this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: false });
          this.mode = "webgl";
        } catch (e) { this.renderer = null; this.mode = "svg"; }
      } else this.mode = "svg";
    }
    if (this.mode === "webgl") this.initGL();
    else if (this.mode === "svg") { this.svgHost = document.createElement("div"); this.svgHost.className = "ev3d-svg"; this.el.insertBefore(this.svgHost, this.el.firstChild); }
    var mo = new MutationObserver(function () { self.applyColors(); self.request(); });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    if (window.matchMedia) {
      var mq = window.matchMedia("(prefers-color-scheme: dark)");
      if (mq.addEventListener) mq.addEventListener("change", function () { self.applyColors(); self.request(); });
    }
  }

  Viewer.prototype.on = function (ev, fn) { this.listeners[ev] = fn; };
  Viewer.prototype.emit = function (ev, data) { if (this.listeners[ev]) this.listeners[ev](data); };

  Viewer.prototype.initGL = function () {
    var self = this, R = this.renderer;
    R.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    R.setClearColor(0x000000, 0);
    var canvas = R.domElement;
    canvas.className = "ev3d-canvas";
    canvas.setAttribute("tabindex", "0");
    canvas.setAttribute("role", "img");
    canvas.setAttribute("aria-label", "Exploded 3D model of an electric vehicle. Drag to rotate, Ctrl and scroll or the plus and minus buttons to zoom, arrow keys to turn. Pick a system with the buttons below the model.");
    this.el.insertBefore(canvas, this.el.firstChild);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 1.6, 0.1, 100);
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8a96a6, 0.85));
    var d1 = new THREE.DirectionalLight(0xffffff, 0.85); d1.position.set(4, 9, 6); this.scene.add(d1);
    var d2 = new THREE.DirectionalLight(0xffffff, 0.35); d2.position.set(-6, 4, -5); this.scene.add(d2);
    // soft contact shadow + faint floor grid
    var sc = document.createElement("canvas"); sc.width = sc.height = 128;
    var g = sc.getContext("2d"), grd = g.createRadialGradient(64, 64, 6, 64, 64, 64);
    grd.addColorStop(0, "rgba(16,34,58,0.32)"); grd.addColorStop(1, "rgba(16,34,58,0)");
    g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(6.4, 3.4), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
    this.shadow.rotation.x = -Math.PI / 2; this.shadow.position.y = 0.002;
    this.scene.add(this.shadow);
    this.grid = new THREE.GridHelper(12, 24, 0x8a96a6, 0x8a96a6);
    this.grid.material.transparent = true; this.grid.material.opacity = 0.16; this.grid.material.depthWrite = false;
    this.scene.add(this.grid);
    this.scene.add(this.model.root);
    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.pickables = this.model.parts;
    this.bindPointer(canvas);
    canvas.addEventListener("webglcontextlost", function (e) { e.preventDefault(); self.lost = true; self.emit("lost"); });
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(function () { self.resize(); });
      this.ro.observe(this.el);
    }
    this.applyColors();
  };

  Viewer.prototype.bindPointer = function (canvas) {
    var self = this, ptrs = {}, start = null, pinch = null, hoverRaf = 0, lastEv = null;
    function pos(e) { var r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top, w: r.width, h: r.height }; }
    canvas.addEventListener("pointerdown", function (e) {
      ptrs[e.pointerId] = { x: e.clientX, y: e.clientY };
      try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
      var ids = Object.keys(ptrs);
      if (ids.length === 1) start = { x: e.clientX, y: e.clientY, t: Date.now(), moved: 0 };
      if (ids.length === 2) { var a = ptrs[ids[0]], b = ptrs[ids[1]]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), r: self.cam.tR }; start = null; }
    });
    canvas.addEventListener("pointermove", function (e) {
      var p = ptrs[e.pointerId];
      if (p) {
        var dx = e.clientX - p.x, dy = e.clientY - p.y;
        p.x = e.clientX; p.y = e.clientY;
        var ids = Object.keys(ptrs);
        if (ids.length === 2 && pinch) {
          var a = ptrs[ids[0]], b = ptrs[ids[1]], d = Math.hypot(a.x - b.x, a.y - b.y);
          if (d > 0) { self.cam.tR = self.clampR(pinch.r * pinch.d / d); self.cam.r = self.cam.tR; self.request(); }
          return;
        }
        if (start) {
          start.moved += Math.abs(dx) + Math.abs(dy);
          self.cam.theta -= dx * 0.008;
          self.cam.phi = Math.max(0.25, Math.min(1.5, self.cam.phi - dy * 0.006));
          self.hideTip();
          self.request();
        }
        return;
      }
      lastEv = e;
      if (!hoverRaf) hoverRaf = requestAnimationFrame(function () { hoverRaf = 0; if (lastEv) self.hover(pos(lastEv), lastEv); });
    });
    function end(e) {
      var wasClick = start && start.moved < 6 && Date.now() - start.t < 600 && Object.keys(ptrs).length === 1;
      delete ptrs[e.pointerId];
      if (Object.keys(ptrs).length < 2) pinch = null;
      if (wasClick) {
        var hit = self.pick(pos(e));
        self.emit("pick", hit ? { sys: hit.userData.sys, sub: hit.userData.sub } : null);
      }
      if (!Object.keys(ptrs).length) start = null;
    }
    canvas.addEventListener("pointerup", end);
    canvas.addEventListener("pointercancel", function (e) { delete ptrs[e.pointerId]; start = null; pinch = null; });
    canvas.addEventListener("pointerleave", function () { lastEv = null; self.setHover(null); self.hideTip(); });
    canvas.addEventListener("wheel", function (e) {
      if (!(e.ctrlKey || e.metaKey)) { self.flashHint(); return; }
      e.preventDefault();
      self.zoom(Math.exp(e.deltaY * 0.0015));
    }, { passive: false });
    canvas.addEventListener("keydown", function (e) {
      var k = e.key, used = true;
      if (k === "ArrowLeft") self.cam.theta += 0.12;
      else if (k === "ArrowRight") self.cam.theta -= 0.12;
      else if (k === "ArrowUp") self.cam.phi = Math.max(0.25, self.cam.phi - 0.08);
      else if (k === "ArrowDown") self.cam.phi = Math.min(1.5, self.cam.phi + 0.08);
      else if (k === "+" || k === "=") self.zoom(0.88);
      else if (k === "-" || k === "_") self.zoom(1.14);
      else used = false;
      if (used) { e.preventDefault(); self.request(); }
    });
  };

  Viewer.prototype.flashHint = function () {
    var h = this.hint;
    h.hidden = false;
    clearTimeout(this._hintT);
    this._hintT = setTimeout(function () { h.hidden = true; }, 1400);
  };
  Viewer.prototype.clampR = function (r) { return Math.max(4.5, Math.min(22, r)); };
  Viewer.prototype.zoom = function (f) { this.cam.tR = this.clampR(this.cam.tR * f); this.request(); };
  Viewer.prototype.resetView = function () {
    this.cam.theta = 0.95; this.cam.phi = 1.18; this.cam.tR = this.fitR || 11;
    this.cam.tTarget.set(0.15, 1.45, 0);
    this.request();
  };

  Viewer.prototype.mount = function (host) {
    if (!host) return;
    if (this.el.parentNode !== host) host.appendChild(this.el);
    if (this.mode === "webgl") { this.resize(); if (!this.intro) { this.intro = true; this.setExplode(0.85, !this.reduced, 0); } }
    else if (this.mode === "svg") this.drawSVG();
    this.request();
  };

  Viewer.prototype.resize = function () {
    if (this.mode !== "webgl") return;
    var w = this.el.clientWidth, h = this.el.clientHeight;
    if (w < 10 || h < 10) return;
    if (this._w === w && this._h === h) return;
    this._w = w; this._h = h;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    // Fit the exploded model: narrow screens need a longer camera distance.
    var vfov = this.camera.fov * Math.PI / 180, hfov = 2 * Math.atan(Math.tan(vfov / 2) * this.camera.aspect);
    var fit = 3.05 / Math.sin(Math.min(vfov, hfov * 0.92) / 2);
    var first = !this.fitR;
    this.fitR = this.clampR(fit);
    if (first || Math.abs(this.cam.tR - (this._lastFit || 0)) < 0.01) { this.cam.tR = this.fitR; this.cam.r = this.fitR; }
    this._lastFit = this.fitR;
    this.request();
  };

  /* Explode 0 (assembled) .. 1 (fully exploded), eased. */
  Viewer.prototype.setExplode = function (t, animate, from) {
    var e = this.explode;
    e.from = from !== undefined ? from : e.t;
    e.target = Math.max(0, Math.min(1, t));
    e.start = performance.now();
    e.dur = animate && !this.reduced ? 1100 : 0;
    if (!e.dur) e.t = e.target;
    this.request();
  };
  Viewer.prototype.applyExplode = function () {
    var t = this.explode.t;
    this.model.parts.forEach(function (m) {
      var u = m.userData;
      m.position.set(u.base.x + u.off.x * t, u.base.y + u.off.y * t, u.base.z + u.off.z * t);
    });
  };

  Viewer.prototype.update = function (s) {
    Object.assign(this.state, s);
    if (this.mode === "webgl") { this.applyColors(); this.focusSelection(); this.renderLabels(true); this.request(); }
    else if (this.mode === "svg") this.drawSVG();
  };

  Viewer.prototype.sysColor = function (sys) {
    var s = this.state.systems.filter(function (x) { return x.id === sys; })[0];
    return cssVar("--s" + (s ? s.color : 1), "#888888");
  };

  Viewer.prototype.applyColors = function () {
    if (!this.model || this.mode !== "webgl") return;
    var self = this, sel = this.state.selection || {}, dark = isDark(), colorOf = this.state.colorOf;
    var ghost = new THREE.Color(dark ? 0x59626d : 0xa7b1bc), edge = new THREE.Color(dark ? 0xdfe7ef : 0x0f2236);
    this.model.parts.forEach(function (m) {
      var u = m.userData, mat = m.material;
      var custom = colorOf ? colorOf(u.sys, u.sub) : null;
      var col = custom ? shade(custom, u.glass ? 0.25 : Math.max(-0.35, Math.min(0.2, u.tint * 0.35))) : shade(self.sysColor(u.sys), u.glass ? 0.55 : u.tint);
      var inSys = !sel.sys || sel.sys === u.sys, inSub = !sel.sub || sel.sub === u.sub;
      var ghosted = !inSys;
      mat.color.copy(ghosted ? ghost : col);
      var op = u.glass ? (ghosted ? 0.06 : 0.32) : ghosted ? 0.11 : (sel.sub && !inSub ? 0.55 : 1);
      mat.opacity = op;
      mat.depthWrite = op > 0.9;
      mat.emissive = mat.emissive || new THREE.Color(0);
      mat.emissive.copy(sel.sub && inSys && inSub && !ghosted ? col.clone().multiplyScalar(0.38) : new THREE.Color(0));
      u.ghost = ghosted;
      u.emBase = mat.emissive.clone();
      if (u.edge) { u.edge.material.color.copy(edge); u.edge.material.opacity = ghosted ? 0.05 : dark ? 0.18 : 0.22; }
    });
    if (this.grid) this.grid.material.opacity = dark ? 0.12 : 0.16;
    this.hovered = null;
  };

  Viewer.prototype.focusSelection = function () {
    var sel = this.state.selection || {};
    if (!sel.sys) { this.cam.tTarget.set(0.15, 1.45, 0); return; }
    var box = new THREE.Box3(), any = false, t = this.explode.target;
    this.model.parts.forEach(function (m) {
      var u = m.userData;
      if (u.sys !== sel.sys || (sel.sub && u.sub !== sel.sub)) return;
      var save = m.position.clone();
      m.position.set(u.base.x + u.off.x * t, u.base.y + u.off.y * t, u.base.z + u.off.z * t);
      m.updateMatrixWorld(true);
      box.expandByObject(m);
      m.position.copy(save);
      any = true;
    });
    if (!any) return;
    var c = box.getCenter(new THREE.Vector3());
    // Pull the orbit target part of the way toward the selection so context stays in view.
    this.cam.tTarget.set(0.15 + (c.x - 0.15) * 0.6, 1.45 + (c.y - 1.45) * 0.6, c.z * 0.6);
  };

  Viewer.prototype.pick = function (p) {
    if (this.mode !== "webgl") return null;
    this.pointer.set(p.x / p.w * 2 - 1, -(p.y / p.h) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    var hits = this.raycaster.intersectObjects(this.pickables, false);
    var solid = hits.filter(function (h) { return !h.object.userData.ghost && !h.object.userData.glass; })[0];
    var glass = hits.filter(function (h) { return !h.object.userData.ghost; })[0];
    var any = hits[0];
    var h = solid || glass || any;
    return h ? h.object : null;
  };
  Viewer.prototype.setHover = function (obj) {
    var key = obj ? obj.userData.sys + "|" + obj.userData.sub : null;
    if (key === this.hovered) return;
    this.hovered = key;
    this.model.parts.forEach(function (m) {
      var u = m.userData;
      if (!m.material.emissive) return;
      if (key && u.sys + "|" + u.sub === key && !u.ghost) m.material.emissive.copy(m.material.color).multiplyScalar(0.3);
      else m.material.emissive.copy(u.emBase || new THREE.Color(0));
    });
    this.el.querySelector("canvas").style.cursor = key ? "pointer" : "grab";
    this.request();
  };
  Viewer.prototype.hover = function (p, e) {
    var hit = this.pick(p);
    this.setHover(hit);
    if (!hit) { this.hideTip(); return; }
    var u = hit.userData, html = this.state.describe ? this.state.describe(u.sys, u.sub, u.label) : u.label;
    this.tip.innerHTML = html;
    this.tip.hidden = false;
    var x = p.x + 14, y = p.y + 14, w = this.tip.offsetWidth, h = this.tip.offsetHeight;
    if (x + w > p.w - 6) x = p.x - w - 14;
    if (y + h > p.h - 6) y = p.y - h - 14;
    this.tip.style.left = Math.max(6, x) + "px";
    this.tip.style.top = Math.max(6, y) + "px";
  };
  Viewer.prototype.hideTip = function () { this.tip.hidden = true; };

  Viewer.prototype.request = function () {
    if (this.mode !== "webgl" || this._raf) return;
    var self = this;
    this._raf = requestAnimationFrame(function () { self._raf = 0; self.frame(); });
  };
  Viewer.prototype.frame = function () {
    if (!this.el.isConnected || this.lost) return;
    var more = false, e = this.explode, c = this.cam;
    if (e.dur) {
      var k = Math.min(1, (performance.now() - e.start) / e.dur), ease = k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
      e.t = e.from + (e.target - e.from) * ease;
      if (k >= 1) e.dur = 0; else more = true;
    }
    var lerp = this.reduced ? 1 : 0.18;
    if (Math.abs(c.r - c.tR) > 0.005) { c.r += (c.tR - c.r) * lerp; more = true; } else c.r = c.tR;
    if (c.target.distanceTo(c.tTarget) > 0.003) { c.target.lerp(c.tTarget, lerp); more = true; } else c.target.copy(c.tTarget);
    this.applyExplode();
    var sp = Math.sin(c.phi);
    this.camera.position.set(c.target.x + c.r * sp * Math.sin(c.theta), c.target.y + c.r * Math.cos(c.phi), c.target.z + c.r * sp * Math.cos(c.theta));
    this.camera.lookAt(c.target);
    this.renderer.render(this.scene, this.camera);
    this.renderLabels();
    if (more) this.request();
  };

  /* System labels pinned to anchor parts. */
  Viewer.prototype.renderLabels = function (rebuild) {
    if (this.mode !== "webgl") return;
    var self = this, sel = this.state.selection || {};
    if (rebuild || !this._labelEls) {
      this.labels.innerHTML = this.state.systems.map(function (s) {
        return '<button class="ev3d-label' + (sel.sys === s.id ? " on" : sel.sys ? " dim" : "") + '" data-sys="' + s.id + '" tabindex="-1"><i class="sys-dot s' + s.color + '"></i>' + s.short + "</button>";
      }).join("");
      this._labelEls = {};
      Array.prototype.forEach.call(this.labels.querySelectorAll(".ev3d-label"), function (b) {
        self._labelEls[b.getAttribute("data-sys")] = b;
        b.onclick = function () { self.emit("pick", { sys: b.getAttribute("data-sys"), sub: null }); };
      });
    }
    var w = this._w || this.el.clientWidth, h = this._h || this.el.clientHeight, v = new THREE.Vector3();
    var anchors = {};
    this.model.parts.forEach(function (m) { if (m.userData.anchor) anchors[m.userData.sys] = anchors[m.userData.sys] || m; });
    var items = [];
    Object.keys(this._labelEls).forEach(function (sys) {
      var el = self._labelEls[sys], m = anchors[sys];
      if (!m) { el.style.display = "none"; return; }
      v.copy(m.position); v.y += 0.12;
      v.project(self.camera);
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1) { el.style.display = "none"; return; }
      el.style.display = "";
      if (!el._bw) { el._bw = el.offsetWidth; el._bh = el.offsetHeight; }
      // Anchor at the label's bottom centre, then keep it inside the canvas.
      var x = (v.x + 1) / 2 * w - el._bw / 2, y = (1 - v.y) / 2 * h - el._bh;
      items.push({ el: el, x: Math.max(4, Math.min(w - el._bw - 4, x)), y: Math.max(4, Math.min(h - el._bh - 4, y)), w: el._bw, h: el._bh });
    });
    // Labels that would overlap are pushed apart vertically (top to bottom), so every system name stays readable.
    items.sort(function (a, b) { return a.y - b.y; });
    items.forEach(function (a, i) {
      for (var pass = 0; pass < 4; pass++) {
        var moved = false;
        for (var j = 0; j < i; j++) {
          var b = items[j];
          if (a.x < b.x + b.w + 4 && b.x < a.x + a.w + 4 && a.y < b.y + b.h + 3 && b.y < a.y + a.h + 3) { a.y = b.y + b.h + 3; moved = true; }
        }
        if (!moved) break;
      }
    });
    items.forEach(function (a) { a.el.style.transform = "translate(" + Math.round(a.x) + "px," + Math.round(Math.min(a.y, h - a.h - 2)) + "px)"; });
  };

  /* ------------------------------------------------------------------ 2D fallback (side view) */
  Viewer.prototype.drawSVG = function () {
    var self = this, sel = this.state.selection || {}, colorOf = this.state.colorOf, t = 0.85;
    var items = [];
    this.model.parts.forEach(function (m) {
      var u = m.userData;
      m.position.set(u.base.x + u.off.x * t, u.base.y + u.off.y * t, u.base.z + u.off.z * t);
      m.updateMatrixWorld(true);
      var b = new THREE.Box3().setFromObject(m);
      if (u.instanced) b = new THREE.Box3(V(-1.0, 0.21 + 0.18 * t, -0.7), V(0.9, 0.31 + 0.18 * t, 0.7));
      items.push({ u: u, x0: b.min.x, x1: b.max.x, y0: b.min.y, y1: b.max.y, z: b.max.z });
    });
    items.sort(function (a, b) { return a.z - b.z; });
    var W = 760, H = 440, sx = function (x) { return (2.9 - x) / 6.4 * W; }, sy = function (y) { return H - 12 - y / 3.9 * (H - 24); };
    var svg = '<svg class="chart ev3d-schem" viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="Exploded side view of the EV; select a system below.">';
    items.forEach(function (it) {
      var u = it.u, custom = colorOf ? colorOf(u.sys, u.sub) : null;
      var fill = custom || self.sysColor(u.sys);
      var dim = sel.sys && sel.sys !== u.sys;
      var x = Math.min(sx(it.x0), sx(it.x1)), w = Math.max(2, Math.abs(sx(it.x1) - sx(it.x0))), y = sy(it.y1), h = Math.max(2, sy(it.y0) - sy(it.y1));
      svg += '<rect x="' + x.toFixed(1) + '" y="' + y.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + h.toFixed(1) + '" rx="3" fill="' + fill + '" fill-opacity="' + (dim ? 0.12 : u.glass ? 0.25 : 0.85) +
        '" stroke="currentColor" stroke-opacity="0.25" data-sys="' + u.sys + '" data-sub="' + u.sub + '" class="click"><title>' + u.label + "</title></rect>";
    });
    svg += "</svg>";
    this.svgHost.innerHTML = svg;
    Array.prototype.forEach.call(this.svgHost.querySelectorAll("rect[data-sys]"), function (r) {
      r.addEventListener("click", function () { self.emit("pick", { sys: r.getAttribute("data-sys"), sub: r.getAttribute("data-sub") }); });
    });
  };

  EVTN.ev3d = {
    available: function () { return !!THREE; },
    get: function () { if (!inst) inst = new Viewer(); return inst; },
    _build: function () { return THREE ? buildModel() : null; }
  };
})();
