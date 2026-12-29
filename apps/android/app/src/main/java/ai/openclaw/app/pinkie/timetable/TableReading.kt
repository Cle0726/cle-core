package ai.openclaw.app.pinkie.timetable

import ai.openclaw.app.NodeApp
import kotlinx.coroutines.CoroutineScope

/** Who reads the page of a school Pinkie has no script for. */
object TableReading {
  /** Set by the timetable's own test activity, which has no account. */
  var standIn: (suspend (system: String, user: String) -> String)? = null

  fun model(
    app: NodeApp,
    scope: CoroutineScope,
  ): TableModel {
    val rules = SchoolScripts(app.assets).tableRules()
    return TableModel(scope) { table -> (standIn ?: app.pinkie::ask)(rules, table) }
  }
}
