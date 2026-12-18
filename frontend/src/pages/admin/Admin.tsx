import { NavLink, Route, Routes } from 'react-router-dom';
import { AdminAccounts } from './AdminAccounts';
import { AdminSeats } from './AdminSeats';
import { AdminWifi } from './AdminWifi';
import { EntrySettings } from './EntrySettings';
import { SeatQr } from './SeatQr';

/** 管理者コンソール: 店舗・座席、席QRの印刷、入店設定、店舗Wi-Fi、店員/管理者アカウントの管理。 */
export function Admin() {
  return (
    <>
      <nav className="subtabs" aria-label="管理メニュー">
        <NavLink to="/admin" end>
          店舗・座席
        </NavLink>
        <NavLink to="/admin/qr">席QR</NavLink>
        <NavLink to="/admin/entry-settings">入店設定</NavLink>
        <NavLink to="/admin/wifi">Wi-Fi</NavLink>
        <NavLink to="/admin/accounts">アカウント</NavLink>
      </nav>
      <Routes>
        <Route index element={<AdminSeats />} />
        <Route path="qr" element={<SeatQr />} />
        <Route path="entry-settings" element={<EntrySettings />} />
        <Route path="wifi" element={<AdminWifi />} />
        <Route path="accounts" element={<AdminAccounts />} />
      </Routes>
    </>
  );
}
