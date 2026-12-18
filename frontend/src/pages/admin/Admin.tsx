import { NavLink, Route, Routes } from 'react-router-dom';
import { AdminSeats } from './AdminSeats';
import { AdminWifi } from './AdminWifi';
import { EntrySettings } from './EntrySettings';
import { SeatQr } from './SeatQr';
import { SeatMonitor } from '../staff/SeatMonitor';

/** 管理画面（ログイン中の店舗アカウントの店舗だけ）: 座席モニター・強制解放、店舗・座席、席QR、入店設定、店舗Wi-Fi。 */
export function Admin() {
  return (
    <>
      <nav className="subtabs" aria-label="管理メニュー">
        <NavLink to="/admin" end>
          座席モニター
        </NavLink>
        <NavLink to="/admin/seats">店舗・座席</NavLink>
        <NavLink to="/admin/qr">席QR</NavLink>
        <NavLink to="/admin/entry-settings">入店設定</NavLink>
        <NavLink to="/admin/wifi">Wi-Fi</NavLink>
      </nav>
      <Routes>
        <Route index element={<SeatMonitor />} />
        <Route path="seats" element={<AdminSeats />} />
        <Route path="qr" element={<SeatQr />} />
        <Route path="entry-settings" element={<EntrySettings />} />
        <Route path="wifi" element={<AdminWifi />} />
      </Routes>
    </>
  );
}
