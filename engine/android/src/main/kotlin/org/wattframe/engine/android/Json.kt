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
        for ((key, value) in map) json.put(key, toJson(value))
        return json
    }

    /**
     * A list must become a [JSONArray] here: `JSONObject.put` keeps any other object as it
     * is, and writes it out later as the text of its `toString()`.
     */
    private fun toJson(value: Any?): Any = when (value) {
        null -> JSONObject.NULL
        is Map<*, *> -> {
            @Suppress("UNCHECKED_CAST")
            toObject(value as Map<String, Any?>)
        }
        is List<*> -> JSONArray().also { array -> for (item in value) array.put(toJson(item)) }
        else -> value
    }

    private fun toValue(value: Any?): Any? = when (value) {
        null, JSONObject.NULL -> null
        is JSONObject -> toMap(value)
        is JSONArray -> List(value.length()) { toValue(value.opt(it)) }
        else -> value
    }
}
