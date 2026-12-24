import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { WarehouseMap2D } from './WarehouseMap2D';

describe('WarehouseMap2D', () => {
  it('renders zones and triggers location selection', () => {
    const onSelect = vi.fn();
    render(
      <WarehouseMap2D
        locations={[
          { id: 1, location_code: 'A-R01-L01-B01', zone_code: 'A', rack_code: 'A-R01', level: 1, bin: 1, status: 'occupied', is_pick_face: true },
          { id: 2, location_code: 'B-R01-L01-B01', zone_code: 'B', rack_code: 'B-R01', level: 1, bin: 1, status: 'available', is_pick_face: false },
        ]}
        onSelectLocation={onSelect}
      />
    );
    expect(screen.getByText('ZONE A')).toBeTruthy();
    expect(screen.getByText('ZONE B')).toBeTruthy();
    fireEvent.click(screen.getByTitle('A-R01-L01-B01 (occupied)'));
    expect(onSelect).toHaveBeenCalledWith(1);
  });
});
