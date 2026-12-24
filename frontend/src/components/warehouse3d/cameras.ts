export interface WarehouseCamera {
  id: string;
  label: string;
  area: string;
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  outdoor?: boolean;
  mount: 'ceiling' | 'wall' | 'pole';
}

/** 8 physical angled CCTV security cameras covering every operational zone, packing line, dock & exterior yard */
export const WAREHOUSE_CAMERAS: WarehouseCamera[] = [
  {
    id: 'CAM-01',
    label: 'Zone A — Fast Pick',
    area: 'Zone A',
    position: [-30.0, 9.2, -13.0],
    target: [-15.5, 1.5, -1.0],
    fov: 52,
    mount: 'wall',
  },
  {
    id: 'CAM-02',
    label: 'Center Cross-Aisle',
    area: 'Zone B',
    position: [-7.5, 9.4, -14.2],
    target: [3.5, 1.4, 3.0],
    fov: 54,
    mount: 'wall',
  },
  {
    id: 'CAM-03',
    label: 'Zone C — Heavy Bulk',
    area: 'Zone C',
    position: [13.5, 9.2, -14.2],
    target: [1.5, 1.6, -1.0],
    fov: 52,
    mount: 'wall',
  },
  {
    id: 'CAM-04',
    label: 'Zone D — Cold Chain',
    area: 'Zone D',
    position: [34.2, 9.0, -13.5],
    target: [21.0, 1.6, -1.0],
    fov: 52,
    mount: 'wall',
  },
  {
    id: 'CAM-05',
    label: 'Packing & Conveyor',
    area: 'Packing',
    position: [-19.5, 7.6, 7.6],
    target: [-4.0, 1.1, 12.2],
    fov: 50,
    mount: 'ceiling',
  },
  {
    id: 'CAM-06',
    label: 'Receiving Bay',
    area: 'Receiving',
    position: [-14.0, 8.2, 6.0],
    target: [-26.5, 1.4, 11.8],
    fov: 50,
    mount: 'ceiling',
  },
  {
    id: 'CAM-07',
    label: 'Dock Doors 01 & 02',
    area: 'Docks',
    position: [9.5, 8.6, 6.4],
    target: [22.8, 1.9, 13.8],
    fov: 54,
    mount: 'ceiling',
  },
  {
    id: 'CAM-08',
    label: 'Exterior Yard & TN 72 CA 0514',
    area: 'Yard',
    position: [35.0, 8.8, 32.0],
    target: [19.5, 2.2, 18.0],
    fov: 48,
    outdoor: true,
    mount: 'pole',
  },
];
