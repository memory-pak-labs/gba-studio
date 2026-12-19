/** @vitest-environment happy-dom */
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { createBlankProjectWithScene } from "../testFixtures/blankProject.js";
import { deriveRoomsWorkspacePresentation } from "../shared/roomsWorkspace";
import { applyTerrainStroke, saveTerrain, terrainLibrary } from "../shared/terrainPaint";
import { createTerrain } from "../shared/terrainShapes";
import { TerrainPanel } from "./TerrainPanel";

afterEach(cleanup);

it("conserva as associações ao alternar a montagem e bloqueia lacunas em terrenos já usados", () => {
  const scene = {
    id: "cena_1",
    name: "Jardim",
    sceneType: "topdown",
    width: 30,
    height: 20,
    backgroundAssetName: "map.png",
    tilemapIndexBase: 1,
    tilemap: Array(600).fill(0)
  };
  const project = {
    ...createBlankProjectWithScene({ name: "Terrenos" }),
    scena: scene,
    scenas: [scene],
    assets: [
      {
        id: "m",
        name: "map.png",
        kind: "Tileset",
        metadata: { source: "Assets/tiles/map.png", width: 32, height: 40 }
      }
    ]
  };
  const brush = { id: "grass", tool: "brush", replace: false } as const;
  const data = applyTerrainStroke(
    saveTerrain(project, createTerrain("grass", "Grama", "map.png", 4, 5, "quarters")),
    "cena_1",
    brush,
    [0]
  );
  const controls = { data, brush, commit: vi.fn(), openCopy: vi.fn(), setBrush: vi.fn(), blocked: false };
  render(
    <TerrainPanel
      controls={controls}
      room={deriveRoomsWorkspacePresentation(data).rooms[0]!}
      url="map.png"
      size={{ width: 32, height: 40 }}
    />
  );
  fireEvent.click(screen.getByRole("button", { name: "Editar terreno Grama" }));
  const dialog = within(screen.getByRole("dialog"));
  expect(dialog.getByText(/Cenas que usam este terreno/)).toHaveTextContent("Jardim");
  fireEvent.click(dialog.getByRole("button", { name: "Limpar peça" }));
  expect(dialog.getByRole("status")).toHaveTextContent("Falta uma peça em map.png.");
  expect(dialog.getByRole("button", { name: "Salvar rascunho" })).toBeDisabled();
  const layout = dialog.getByRole("combobox", { name: "Montagem" });
  fireEvent.change(layout, { target: { value: "full" } });
  expect(dialog.getByText("4/47")).toBeInTheDocument();
  fireEvent.change(layout, { target: { value: "quarters" } });
  expect(dialog.getByText("19/20")).toBeInTheDocument();
  const tile = dialog.getByRole("spinbutton");
  fireEvent.change(tile, { target: { value: "5" } });
  fireEvent.keyDown(tile, { key: "Enter" });
  fireEvent.click(dialog.getByRole("button", { name: "Salvar terreno" }));
  expect(controls.commit).toHaveBeenCalledTimes(1);
  expect(terrainLibrary(controls.commit.mock.calls[0][0])[0].pieces[0]).toBe(5);
  expect(terrainLibrary(data)[0].pieces[0]).toBe(1);
});
