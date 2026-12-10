/** @file 部門樹與帳號所屬部門 API 的封裝，並提供把部門清單排成樹狀順序的工具。 */
import { requestJson } from '../apiClient';

/** 部門，對應後端 DepartmentResponse。 */
export interface Department {
  /** 識別碼。 */ id: number;
  /** 上層部門；最上層為 null。 */ parentId: number | null;
  /** 部門類型代號（例如 region、store）。 */ type: string;
  /** 名稱。 */ name: string;
  /** 是否啟用；停用的部門不能再指派帳號。 */ isActive: boolean;
}

/** 新增或修改部門的內容。 */
export type DepartmentInput = Omit<Department, 'id'>;

/** 帳號所屬部門，對應後端 UserDepartmentResponse。 */
export interface UserDepartment {
  /** 帳號。 */ userId: number;
  /** 部門；沒有部門為 null。 */ departmentId: number | null;
}

/** 依樹狀順序排列的部門與它的深度。 */
export interface DepartmentNode {
  /** 部門。 */ department: Department;
  /** 深度，最上層為 0。 */ depth: number;
}

/**
 * 把部門清單排成樹狀順序（上層在前、下層緊接在後）。
 * @param departments 同一租戶的全部部門。
 * @returns 依樹狀順序排列的節點。
 */
export function toTree(departments: readonly Department[]): DepartmentNode[] {
  const result: DepartmentNode[] = [];
  const visit = ({ parentId, depth }: { parentId: number | null; depth: number }) => {
    for (const department of departments.filter(item => item.parentId === parentId)) {
      result.push({ department, depth });
      visit({ parentId: department.id, depth: depth + 1 });
    }
  };
  visit({ parentId: null, depth: 0 });
  return result;
}

/**
 * 列出部門。
 * @returns 部門清單。
 */
export function listDepartmentsApi(): Promise<Department[]> {
  return requestJson<Department[]>({ url: '/api/departments', fallback: '無法取得部門清單' });
}

/**
 * 新增或修改部門。
 * @param input 部門識別碼（新增時為 null）與內容。
 * @returns 儲存後的部門。
 */
export function saveDepartmentApi({ id, department }: { id: number | null; department: DepartmentInput }): Promise<Department> {
  return requestJson<Department>({ url: id === null ? '/api/departments' : `/api/departments/${id}`, method: id === null ? 'POST' : 'PUT', body: department, fallback: '儲存部門失敗' });
}

/**
 * 列出帳號所屬部門。
 * @returns 帳號與部門。
 */
export function listUserDepartmentsApi(): Promise<UserDepartment[]> {
  return requestJson<UserDepartment[]>({ url: '/api/user-departments', fallback: '無法取得帳號部門' });
}

/**
 * 調整帳號所屬部門。
 * @param input 帳號與部門（null 代表不屬於任何部門）。
 */
export function setUserDepartmentApi({ userId, departmentId }: { userId: number; departmentId: number | null }): Promise<void> {
  return requestJson<void>({ url: `/api/users/${userId}/department`, method: 'PUT', body: { departmentId }, fallback: '調整帳號部門失敗' });
}
