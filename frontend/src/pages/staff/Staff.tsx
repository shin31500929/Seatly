import { NavLink, Route, Routes } from 'react-router-dom';
import { EntryQr } from './EntryQr';
import { SeatMonitor } from './SeatMonitor';

export function Staff() {
  return (
    <>
      <nav className="subtabs" aria-label="店員メニュー">
        <NavLink to="/staff" end>
          座席モニター
        </NavLink>
        <NavLink to="/staff/qr">入店QR</NavLink>
      </nav>
      <Routes>
        <Route index element={<SeatMonitor />} />
        <Route path="qr" element={<EntryQr />} />
      </Routes>
    </>
  );
}
