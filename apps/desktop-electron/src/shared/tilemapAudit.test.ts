import { describe, expect, it } from "vitest";
import { auditProjectTilemapWarnings, auditProjectTilemapBlockingErrors, tilemapAuditWarningLabels, tilemapGbaMaxTileIndex } from "./tilemapAudit.js";

describe("auditProjectTilemapWarnings", () => {
  it("validates affine racing editor source cells separately from deduplicated hardware tiles",()=>{
    const room={name:'race',runtime:{type:'racing',config:{presentation:'pseudo3d',topdownTrack:{},pseudo3dVisuals:{floorTilemapId:'floor.png'}}},tilemap:[0,1,4096]};
    const data={scenas:[room],assets:[{name:'floor.png',metadata:{width:512,height:512}}]};
    expect(auditProjectTilemapWarnings(data)).toEqual([]);
    room.tilemap=[4097];
    expect(auditProjectTilemapBlockingErrors(data).join(' ')).toMatch(/4097/);
  });
  it.each(["topdown", "platformer"])("distinguishes source cells from hardware indices for %s", sceneType => {
    const assets = [{ name: "map.png", kind: "Tileset", metadata: { source: "map.png", width: 256, height: 256 } }];
    const room = { name: "Escarpa", sceneType, tilemapIndexBase: 1, backgroundAssetName: "map.png", tilemap: [-1, 0, 1024] };
    const audit = (extra: Record<string, unknown>) => auditProjectTilemapBlockingErrors({ assets, scenas: [{ ...room, ...extra }] });
    expect(audit({})).toEqual([]);
    expect(audit({ tilemap: [1025] }).join(" ")).toMatch(/map.png.*1025.*1024/);
    expect(audit({ tilemapIndexBase: 0 }).join(" ")).toContain("1023");
    expect(audit({ gbStudioUseBackgroundLayout: true }).join(" ")).toContain("1023");
    expect(audit({ backgroundAssetName: "missing.png" }).join(" ")).toContain("1023");
    expect(audit({ tilemap: [-2] }).join(" ")).toContain("negativo");
  });

  it("checks the BG1 source even if it is hidden by the composed tilemap", () => {
    const room = { name: "Vale", sceneType: "platformer", tilemapIndexBase: 1, backgroundAssetName: "base.png", tilemap: [1],
      tileLayers: [{ mapping: "BG2", tilemap: [1] }, { mapping: "BG1", tilemap: [5], tileSourceAssetNames: ["small.png"] }] };
    const assets = [{ name: "small.png", kind: "Tileset", metadata: { source: "small.png", width: 16, height: 16 } }];
    expect(auditProjectTilemapBlockingErrors({ assets, scenas: [room] }).join(" ")).toMatch(/Vale\/BG1.*small.png.*5.*4/);
  });

  it("uses persisted rooms when there is no authored scene list", () => {
    const rooms = [{ name: "Persistida", tilemap: [1024] }];
    expect(auditProjectTilemapBlockingErrors({ rooms }).join(" ")).toContain("Persistida");
    expect(auditProjectTilemapWarnings({ rooms, scenas: [{ name: "Ativa", tilemap: [0] }] })).toEqual([]);
  });

  it("flags tile indices above the GBA practical limit", () => {
    const warnings = auditProjectTilemapWarnings({
      scenas: [
        {
          name: "overworld",
          tilemap: [0, 1, tilemapGbaMaxTileIndex + 5]
        }
      ]
    });

    expect(warnings).toEqual([
      `${tilemapAuditWarningLabels.tileIndexAboveHardwareLimit} (overworld: max=${tilemapGbaMaxTileIndex + 5})`
    ]);
  });

  it("flags invalid negative tile indices but ignores the empty-tile sentinel", () => {
    const warnings = auditProjectTilemapWarnings({
      scenas: [
        {
          name: "broken",
          tilemap: [-1, -2, 0],
          layers: [
            { mapping: "BG2", tilemap: [0, -3, 1] }
          ]
        }
      ]
    });

    expect(warnings).toEqual([
      `${tilemapAuditWarningLabels.negativeTileIndex} (broken)`,
      `${tilemapAuditWarningLabels.negativeTileIndex} (broken/BG2)`
    ]);
  });

  it("returns no warnings for valid tilemaps", () => {
    expect(auditProjectTilemapWarnings({
      scenas: [{ name: "start", tilemap: [0, 1, 2, 3] }]
    })).toEqual([]);
  });
});

describe("auditProjectTilemapBlockingErrors", () => {
  it("returns prefixed blocking errors for invalid tilemaps", () => {
    const errors = auditProjectTilemapBlockingErrors({
      scenas: [{ name: "broken", tilemap: [tilemapGbaMaxTileIndex + 1] }]
    });

    expect(errors).toEqual([
      `Tilemap: ${tilemapAuditWarningLabels.tileIndexAboveHardwareLimit} (broken: max=${tilemapGbaMaxTileIndex + 1})`
    ]);
  });
});
