import { NavLink, Route, Routes } from 'react-router-dom';
import { AdminAccounts } from './AdminAccounts';
import { AdminSeats } from './AdminSeats';

/** 管理者コンソール: 店舗・座席の管理と、店員/管理者アカウントの管理。 */
export function Admin() {
  return (
    <>
      <nav className="subtabs" aria-label="管理メニュー">
        <NavLink to="/admin" end>
          店舗・座席
        </NavLink>
        <NavLink to="/admin/accounts">アカウント</NavLink>
      </nav>
      <Routes>
        <Route index element={<AdminSeats />} />
        <Route path="accounts" element={<AdminAccounts />} />
      </Routes>
    </>
  );
}
