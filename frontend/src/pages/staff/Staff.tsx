import { Route, Routes } from 'react-router-dom';
import { SeatMonitor } from './SeatMonitor';

/** 店員画面: 座席モニター（店舗の設定は管理者コンソールで行う）。 */
export function Staff() {
  return (
    <Routes>
      <Route index element={<SeatMonitor />} />
    </Routes>
  );
}
