// Studies: White in white: if energy is conserved, the balls all but vanish
import { scene, shape, matter, mm, cm } from "griddle";
export default scene("white", s => {
  const rough = s.range("rough", { min: 0, max: 1, value: 0.3 });
  s.put("matt", shape.sphere(cm(3)).at(cm(-7), 0, 0).of(matter("matt").color("#ffffff").rough(1).ior(1.0001)));
  s.put("metal", shape.sphere(cm(3)).of(matter("mirror").color("#ffffff").metal().rough(rough)));
  s.put("clear", shape.sphere(cm(3)).at(cm(7), 0, 0).of(matter("glass").clear({ ior: 1.5 })));
  s.sky({ top: "#ffffff", horizon: "#ffffff", ground: "#ffffff", power: 0.6 }); s.look({ exposure: 1, tone: "plain", bounces: 40, vignette: 0 });
  s.camera(c => c.lens(mm(50), 16).at(0, 0, cm(48)).look([0, 0, 0]));
});
