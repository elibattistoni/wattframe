package org.wattframe.engine.android

import com.getcapacitor.JSObject
import org.json.JSONArray
import org.json.JSONObject

/**
 * Between Capacitor's JSON and the plain Kotlin values of the bridge (`engine/core`, package
 * `bridge`): an object is a map, an array a list, JSON's null is null.
 */
internal object Json {

    fun toMap(json: JSONObject): Map<String, Any?> {
        val map = LinkedHashMap<String, Any?>()
        for (key in json.keys()) map[key] = toValue(json.opt(key))
        return map
    }

    fun toObject(map: Map<String, Any?>): JSObject {
        val json = JSObject()
        for ((key, value) in map) {
            @Suppress("UNCHECKED_CAST")
            val v: Any = when (value) {
                null -> JSONObject.NULL
                is Map<*, *> -> toObject(value as Map<String, Any?>)
                else -> value
            }
            json.put(key, v)
        }
        return json
    }

    private fun toValue(value: Any?): Any? = when (value) {
        null, JSONObject.NULL -> null
        is JSONObject -> toMap(value)
        is JSONArray -> List(value.length()) { toValue(value.opt(it)) }
        else -> value
    }
}
