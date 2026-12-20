import initSqlJs from "sql.js"
import wasmUrl from "sql.js/dist/sql-wasm-browser.wasm?url"

export const loadSql = () => initSqlJs({ locateFile: () => wasmUrl })
