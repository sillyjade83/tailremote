get_filename_component(viewer_root "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS
  "${viewer_root}/VERSION" "${viewer_root}/scripts/stamp-web.py")
if(NOT TAILREMOTE_VERSION)
  file(STRINGS "${viewer_root}/VERSION" TAILREMOTE_VERSION LIMIT_COUNT 1)
endif()
find_package(Python3 REQUIRED COMPONENTS Interpreter)
file(GLOB viewer_sources CONFIGURE_DEPENDS "${viewer_root}/web/*")
set_property(DIRECTORY APPEND PROPERTY CMAKE_CONFIGURE_DEPENDS ${viewer_sources})
set(stamp_web "${Python3_EXECUTABLE}" "${viewer_root}/scripts/stamp-web.py")
execute_process(COMMAND ${stamp_web} --hash "${TAILREMOTE_VERSION}"
  OUTPUT_VARIABLE TAILREMOTE_BUILD OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)

function(stage_viewer output)
  if(CMAKE_CURRENT_BINARY_DIR STREQUAL CMAKE_CURRENT_SOURCE_DIR OR
     CMAKE_CURRENT_BINARY_DIR STREQUAL viewer_root)
    message(FATAL_ERROR "Stage the viewer in a separate build directory")
  endif()
  add_custom_target(sync_web ALL
    COMMAND ${CMAKE_COMMAND} -E rm -rf "${output}"
    COMMAND ${CMAKE_COMMAND} -E copy_directory "${viewer_root}/web" "${output}"
    COMMAND ${stamp_web} "${output}" "${TAILREMOTE_VERSION}"
    VERBATIM)
endfunction()
